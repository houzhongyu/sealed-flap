import test from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_BID_SPECS,
  SealedFlapAuction,
  computeBidCommitment,
  buildFlapSdkSnippet,
} from "../engine/sealed-flap-engine.mjs";
import { createSealedFlapServer } from "../server.mjs";

test("Commit phase conceals bid amounts and limit prices from public snapshot until reveal", async () => {
  const auction = new SealedFlapAuction();
  const snap = await auction.initDefault({ commitAll: true });
  assert.equal(snap.phase, "COMMIT");
  assert.equal(snap.totalCommitted, 6);
  for (const b of snap.bids) {
    assert.equal(b.bnbBudget, null);
    assert.equal(b.maxPriceMicroBnb, null);
    assert.ok(b.commitHash.startsWith("0x"));
  }
});

test("Tampered reveal fails SHA-256 verification with HTTP 403 ERR_COMMIT_MISMATCH", async () => {
  const auction = new SealedFlapAuction();
  await auction.initDefault({ commitAll: true });
  auction.openRevealPhase();

  const spec = INITIAL_BID_SPECS[0];
  const bad = await auction.revealBid({
    bidId: spec.id,
    bnbBudget: spec.bnbBudget + 1.0, // Tampered budget
    maxPriceMicroBnb: spec.maxPriceMicroBnb,
    salt: spec.salt,
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.httpStatus, 403);
  assert.equal(bad.errorCode, "ERR_COMMIT_MISMATCH");
});

test("Uniform clearing enforces 5% anti-whale cap, slashes unrevealed griefer bond, and achieves 0% sniper capture", async () => {
  const auction = new SealedFlapAuction();
  await auction.initDefault({ commitAll: true });
  auction.openRevealPhase();

  for (const spec of INITIAL_BID_SPECS) {
    if (spec.willReveal) {
      const r = await auction.revealBid({
        bidId: spec.id,
        bnbBudget: spec.bnbBudget,
        maxPriceMicroBnb: spec.maxPriceMicroBnb,
        salt: spec.salt,
      });
      assert.equal(r.ok, true);
    }
  }

  const res = await auction.finalizeUniformClearing();
  assert.equal(res.ok, true);
  assert.equal(res.clearing.sealedFlapSniperCapturePct, 0);
  assert.equal(res.clearing.slashedGriefersCount, 1);
  assert.equal(res.clearing.slashedPoolBnb, 0.05);
  assert.equal(res.clearing.cappedWhalesCount, 1); // Only the 18 BNB Whale Bot exceeds 500k tokens @ 1.8 uBNB -> capped strictly at 500k!

  const snap = auction.getSnapshot();
  const whale = snap.bids.find((b) => b.id === "bid-03");
  assert.equal(whale.tokensAllocated, 500000);
  assert.ok(whale.bnbRefunded > 16);
});

test("Commitment hash is deterministic and sensitive to buyer, budget, price, and salt", async () => {
  const h1 = await computeBidCommitment(INITIAL_BID_SPECS[0]);
  const h2 = await computeBidCommitment(INITIAL_BID_SPECS[0]);
  const h3 = await computeBidCommitment({ ...INITIAL_BID_SPECS[0], maxPriceMicroBnb: 2.3 });
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.ok(buildFlapSdkSnippet().includes("commitBid"));
});

test("Submitting a commit below the 0.05 BNB anti-griefing bond fails with ERR_INSUFFICIENT_BOND", async () => {
  const auction = new SealedFlapAuction();
  await auction.initDefault({ commitAll: false });
  const low = await auction.submitCommit({
    buyer: "0x1111111111111111111111111111111111111111",
    bnbBudget: 0.01,
    maxPriceMicroBnb: 2.0,
  });
  assert.equal(low.ok, false);
  assert.equal(low.errorCode, "ERR_INSUFFICIENT_BOND");
});

test("Live HTTP SealedFlap server executes /health, /api/open-reveal, /api/reveal (403 & 200), and /api/clear", async () => {
  const { server } = await createSealedFlapServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();

  try {
    const h = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
    assert.equal(h.ok, true);
    assert.equal(h.service, "sealed-flap");

    await fetch(`http://127.0.0.1:${port}/api/open-reveal`, { method: "POST" });

    // Forged reveal -> HTTP 403
    const bad = await fetch(`http://127.0.0.1:${port}/api/reveal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bidId: INITIAL_BID_SPECS[0].id,
        bnbBudget: 99,
        maxPriceMicroBnb: 2.2,
        salt: INITIAL_BID_SPECS[0].salt,
      }),
    });
    assert.equal(bad.status, 403);

    // Honest reveals -> HTTP 200 + uniform clear
    for (const s of INITIAL_BID_SPECS.filter((x) => x.willReveal)) {
      const ok = await fetch(`http://127.0.0.1:${port}/api/reveal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bidId: s.id, bnbBudget: s.bnbBudget, maxPriceMicroBnb: s.maxPriceMicroBnb, salt: s.salt }),
      });
      assert.equal(ok.status, 200);
    }

    const cleared = await fetch(`http://127.0.0.1:${port}/api/clear`, { method: "POST" });
    assert.equal(cleared.status, 200);
    const clrJson = await cleared.json();
    assert.equal(clrJson.clearing.sealedFlapSniperCapturePct, 0);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});
