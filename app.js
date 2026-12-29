import {
  INITIAL_BID_SPECS,
  LAUNCH_SCENARIOS,
  SealedFlapAuction,
  buildFlapSdkSnippet,
} from "./engine/sealed-flap-engine.mjs";

const SOLIDITY_PREVIEW = `// SPDX-License-Identifier: MIT — contracts/SealedFlapLaunchpad.sol
contract SealedFlapLaunchpad {
    uint16 public constant MAX_WALLET_SHARE_BPS = 500; // 5.00% anti-whale cap

    function commitBid(bytes32 commitHash) external payable {
        if (block.timestamp > commitDeadline) revert WrongPhase();
        if (msg.value < minBondWei) revert InsufficientBond();
        bids[msg.sender] = SealedBid(commitHash, msg.value, 0, 0, false, false, false);
        emit BidCommitted(msg.sender, commitHash, msg.value);
    }

    function revealBid(uint256 bnbBudget, uint256 maxPriceWei, bytes32 salt) external {
        bytes32 computed = sha256(abi.encodePacked(msg.sender, bnbBudget, maxPriceWei, salt));
        if (computed != bids[msg.sender].commitHash) revert CommitMismatch();
        bids[msg.sender].revealed = true;
        bids[msg.sender].revealedBudget = bnbBudget;
        bids[msg.sender].maxPriceWei = maxPriceWei;
    }

    function finalizeAndSeedFlap(uint256 _uniformPriceWei, uint256 _totalBnb, bytes32 _merkleRoot) external {
        flapPortal.seedBondingCurve{value: _totalBnb}(token, _totalBnb, _merkleRoot);
    }
}`;

const state = {
  liveServer: false,
  localAuction: new SealedFlapAuction(),
  snapshot: null,
  lastOutcome: null,
  scenarioId: "fair_uniform_clear",
  codeTab: "solidity",
};

const el = {
  runtimeBadge: document.getElementById("runtimeBadge"),
  runtimeBadgeText: document.getElementById("runtimeBadgeText"),
  btnResetAuction: document.getElementById("btnResetAuction"),
  scenarioButtons: document.getElementById("scenarioButtons"),
  scenarioDesc: document.getElementById("scenarioDesc"),
  kpiPhaseTag: document.getElementById("kpiPhaseTag"),
  kpiSniperPct: document.getElementById("kpiSniperPct"),
  kpiPriceSub: document.getElementById("kpiPriceSub"),
  kpiSeedBnb: document.getElementById("kpiSeedBnb"),
  kpiSlashSub: document.getElementById("kpiSlashSub"),
  kpiCappedSub: document.getElementById("kpiCappedSub"),
  statusBanner: document.getElementById("statusBanner"),
  statusPill: document.getElementById("statusPill"),
  statusMsg: document.getElementById("statusMsg"),
  pipelineSvg: document.getElementById("pipelineSvg"),
  inputBidTag: document.getElementById("inputBidTag"),
  inputBidBnb: document.getElementById("inputBidBnb"),
  inputBidPrice: document.getElementById("inputBidPrice"),
  btnAddAndClear: document.getElementById("btnAddAndClear"),
  btnShowCommitPrivacy: document.getElementById("btnShowCommitPrivacy"),
  btnTestTamper: document.getElementById("btnTestTamper"),
  httpBadge: document.getElementById("httpBadge"),
  phaseTag: document.getElementById("phaseTag"),
  checksGrid: document.getElementById("checksGrid"),
  merkleTag: document.getElementById("merkleTag"),
  receiptPre: document.getElementById("receiptPre"),
  bidsCountPill: document.getElementById("bidsCountPill"),
  bidsTableBody: document.getElementById("bidsTableBody"),
  tabSolidity: document.getElementById("tabSolidity"),
  tabSdk: document.getElementById("tabSdk"),
  btnCopyCode: document.getElementById("btnCopyCode"),
  codeBlock: document.getElementById("codeBlock"),
  toast: document.getElementById("toast"),
};

let toastTimer = null;
function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove("is-visible"), 2200);
}

function escapeHtml(s) {
  return String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function shortHex(hex, left = 10, right = 6) {
  const s = String(hex || "");
  if (s.length <= left + right + 3) return s;
  return `${s.slice(0, left)}...${s.slice(-right)}`;
}

async function detectServer() {
  try {
    const r = await fetch("/health", { cache: "no-store" });
    if (!r.ok) return;
    const d = await r.json();
    if (d && d.ok && d.service === "sealed-flap") {
      state.liveServer = true;
      el.runtimeBadge.classList.remove("runtime-sim");
      el.runtimeBadge.classList.add("runtime-live");
      el.runtimeBadgeText.textContent = "LIVE SEALEDFLAP NODE";
    }
  } catch {
    state.liveServer = false;
  }
}

async function apiPost(path, body, localFn) {
  if (state.liveServer) {
    const r = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    const d = await r.json();
    if (d.snapshot) state.snapshot = d.snapshot;
    return { ...d, httpStatus: r.status };
  }
  const out = await localFn();
  state.snapshot = state.localAuction.getSnapshot();
  return out;
}

function renderPipelineSvg(snap, outcome) {
  const isErr = outcome && !outcome.ok;
  const isCommitOnly = snap?.phase === "COMMIT";
  const clr = snap?.clearing;
  const accent = isErr ? "#EF4444" : isCommitOnly ? "#F97316" : "#84CC16";

  const parts = [];
  parts.push(`<rect x="0" y="0" width="1120" height="270" rx="8" fill="#0B100D"/>`);

  parts.push(`<text x="160" y="24" text-anchor="middle" fill="#647A6A" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" letter-spacing="0.06em">PHASE 1 · SEALED COMMIT</text>`);
  parts.push(`<text x="560" y="24" text-anchor="middle" fill="#647A6A" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" letter-spacing="0.06em">PHASE 2 · SHA-256 REVEAL &amp; CAP</text>`);
  parts.push(`<text x="952" y="24" text-anchor="middle" fill="#647A6A" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" letter-spacing="0.06em">PHASE 3 · FLAP CURVE SEED</text>`);

  // Box 1: Commit Phase
  parts.push(`<rect x="18" y="40" width="284" height="188" rx="10" fill="#121A15" stroke="${isCommitOnly ? "#F97316" : "#84CC16"}" stroke-width="1.7"/>`);
  parts.push(`<text x="34" y="66" fill="#BEF264" font-family="JetBrains Mono, monospace" font-size="12" font-weight="700">SHA-256 Sealed Bids (${snap.totalCommitted})</text>`);
  parts.push(`<text x="34" y="88" fill="#98AB9D" font-family="Inter, sans-serif" font-size="11.5">Budget &amp; Limit Price: HIDDEN</text>`);
  parts.push(`<rect x="34" y="102" width="252" height="54" rx="6" fill="#0B100D" stroke="#233328" stroke-width="1"/>`);
  parts.push(`<text x="44" y="122" fill="#98AB9D" font-family="JetBrains Mono, monospace" font-size="10">H(buyer | budget | maxPrice | salt)</text>`);
  parts.push(`<text x="44" y="142" fill="#FB923C" font-family="JetBrains Mono, monospace" font-size="10">Anti-Grief Bond: ${snap.grieferBondBnb} BNB min</text>`);
  parts.push(`<text x="34" y="179" fill="#A3E635" font-family="Inter, sans-serif" font-size="11.5">MEV Bots see 0 price signals</text>`);
  parts.push(`<text x="34" y="199" fill="#647A6A" font-family="JetBrains Mono, monospace" font-size="10">Block-0 Sniper Front-Run: 0%</text>`);

  // Arrow 1 -> 2
  parts.push(`<path d="M 302 134 L 386 134" fill="none" stroke="${isCommitOnly ? "#647A6A" : "#84CC16"}" stroke-width="2.4" ${isCommitOnly ? 'stroke-dasharray="6 5"' : ""}/>`);
  parts.push(`<polygon points="386,128 396,134 386,140" fill="${isCommitOnly ? "#647A6A" : "#84CC16"}"/>`);

  // Box 2: Reveal & Anti-Whale Engine
  const midFill = isErr ? "#241216" : isCommitOnly ? "#151A16" : "#122114";
  parts.push(`<rect x="398" y="40" width="324" height="188" rx="10" fill="${midFill}" stroke="${accent}" stroke-width="2"/>`);
  parts.push(`<text x="560" y="66" text-anchor="middle" fill="#F0F5F1" font-family="JetBrains Mono, monospace" font-size="12.5" font-weight="700">REVEAL &amp; UNIFORM SOLVER</text>`);
  parts.push(`<text x="416" y="92" fill="${isErr ? "#FCA5A5" : "#BEF264"}" font-family="Inter, sans-serif" font-size="11.5">1. Commit Hash Check: ${
    isErr ? "MISMATCH (HTTP 403)" : isCommitOnly ? "WAITING FOR REVEAL" : `${snap.revealedCount}/${snap.totalCommitted} VERIFIED`
  }</text>`);
  parts.push(`<text x="416" y="114" fill="#FB923C" font-family="Inter, sans-serif" font-size="11.5">2. Anti-Whale Rule: Max 5% (500k tokens)</text>`);
  parts.push(`<text x="416" y="136" fill="${snap.slashedCount > 0 ? "#FB923C" : "#98AB9D"}" font-family="Inter, sans-serif" font-size="11.5">3. Griefer Slashing: ${snap.slashedCount} slashed (+${snap.slashedPoolBnb} BNB)</text>`);
  parts.push(`<rect x="416" y="156" width="288" height="52" rx="7" fill="#0B100D" stroke="${accent}" stroke-width="1.2"/>`);
  parts.push(`<text x="560" y="178" text-anchor="middle" fill="${accent}" font-family="JetBrains Mono, monospace" font-size="11.5" font-weight="700">${
    isErr
      ? "ERR_COMMIT_MISMATCH"
      : isCommitOnly
      ? "BIDS SEALED — 0 AMOUNTS LEAKED"
      : `UNIFORM PRICE: ${clr.uniformPriceMicroBnb} µBNB`
  }</text>`);
  parts.push(`<text x="560" y="198" text-anchor="middle" fill="#98AB9D" font-family="JetBrains Mono, monospace" font-size="10">${
    isErr
      ? "Tampered reveal rejected before clearing"
      : isCommitOnly
      ? "MEV searchers blind until commit cutoff"
      : "Every winning buyer pays identical fair price"
  }</text>`);

  // Arrow 2 -> 3
  parts.push(`<path d="M 722 134 L 798 134" fill="none" stroke="${clr ? "#84CC16" : "#324A3A"}" stroke-width="2.4" ${clr ? "" : 'stroke-dasharray="6 5"'}/>`);
  parts.push(`<polygon points="798,128 808,134 798,140" fill="${clr ? "#84CC16" : "#324A3A"}"/>`);

  // Box 3: Flap Bonding Curve Seed
  parts.push(`<rect x="810" y="40" width="292" height="188" rx="10" fill="#121A15" stroke="${clr ? "#84CC16" : "#324A3A"}" stroke-width="1.7"/>`);
  parts.push(`<text x="826" y="66" fill="${clr ? "#BEF264" : "#98AB9D"}" font-family="JetBrains Mono, monospace" font-size="12" font-weight="700">FLAP BONDING CURVE</text>`);
  if (clr) {
    parts.push(`<text x="826" y="98" fill="#A3E635" font-family="JetBrains Mono, monospace" font-size="15" font-weight="700">${clr.totalSeedLiquidityBnb} BNB Seeded</text>`);
    parts.push(`<text x="826" y="124" fill="#E2EDE5" font-family="Inter, sans-serif" font-size="11.5">Tokens Allocated: ${clr.totalTokensSold.toLocaleString()}</text>`);
    parts.push(`<text x="826" y="146" fill="#FB923C" font-family="Inter, sans-serif" font-size="11.5">Whales Capped: ${clr.cappedWhalesCount} · Griefers Slashed: ${clr.slashedGriefersCount}</text>`);
    parts.push(`<text x="826" y="176" fill="#98AB9D" font-family="JetBrains Mono, monospace" font-size="10">Merkle Root: ${escapeHtml(shortHex(clr.allocationMerkleRoot, 10, 6))}</text>`);
    parts.push(`<text x="826" y="198" fill="#BEF264" font-family="JetBrains Mono, monospace" font-size="10">0% Block-0 MEV Sniper Extraction</text>`);
  } else {
    parts.push(`<text x="826" y="106" fill="#FB923C" font-family="JetBrains Mono, monospace" font-size="12.5" font-weight="700">AWAITING CLEAR</text>`);
    parts.push(`<text x="826" y="134" fill="#98AB9D" font-family="Inter, sans-serif" font-size="11.5">Flap curve seeds atomically once</text>`);
    parts.push(`<text x="826" y="154" fill="#98AB9D" font-family="Inter, sans-serif" font-size="11.5">SHA-256 reveals finalize</text>`);
  }

  // Footer
  const foot = isErr
    ? "TAMPER PROTECTION ACTIVE · SHA-256 REVEAL MISMATCH REJECTED (HTTP 403)"
    : isCommitOnly
    ? "SEALED COMMIT PHASE · EXACT BUDGETS & LIMIT PRICES HIDDEN FROM BSC MEMPOOL"
    : "FLAP PROGRAMMABLE CURVE SEEDED · UNIFORM PRICE · 5% WHALE CAP · 0% SNIPER CAPTURE";
  parts.push(`<text x="560" y="256" text-anchor="middle" fill="${accent}" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" letter-spacing="0.05em">${escapeHtml(foot)}</text>`);

  el.pipelineSvg.innerHTML = parts.join("");
}

function renderBidTable(snap) {
  el.bidsCountPill.textContent = `${snap.bids.length} bids`;
  el.bidsTableBody.innerHTML = snap.bids
    .map((b) => {
      const statusBadge = b.slashed
        ? `<span class="badge-bad">SLASHED</span>`
        : b.cappedByWhaleRule
        ? `<span class="badge-orange">5% CAPPED</span>`
        : b.revealed
        ? `<span class="badge-good">FILLED</span>`
        : `<span class="badge-orange">SEALED</span>`;
      const revealedTxt = b.revealed ? `${b.bnbBudget} BNB @ ${b.maxPriceMicroBnb}µ` : "Hidden (SHA-256)";
      return `
        <tr>
          <td>
            <span class="cell-main">${escapeHtml(b.tag)}</span>
            <span class="cell-sub">${escapeHtml(b.id)} · ${escapeHtml(shortHex(b.commitHash, 8, 4))}</span>
          </td>
          <td class="mono-nowrap">${revealedTxt}</td>
          <td class="mono-nowrap">${b.tokensAllocated > 0 ? b.tokensAllocated.toLocaleString() : "—"}</td>
          <td class="mono-nowrap">${b.bnbRefunded > 0 ? `${b.bnbRefunded} BNB` : "0"}</td>
          <td>${statusBadge}</td>
        </tr>`;
    })
    .join("");
}

function renderAll(outcome) {
  const snap = state.snapshot;
  state.lastOutcome = outcome;
  if (!snap) return;

  const clr = snap.clearing;
  el.kpiPhaseTag.textContent = snap.phase;
  el.kpiSniperPct.textContent = "0%";
  el.kpiPriceSub.textContent = clr ? `Uniform ${clr.uniformPriceMicroBnb} µBNB/token` : "Sealed — 0 mempool signals";
  el.kpiSeedBnb.textContent = clr ? String(clr.totalSeedLiquidityBnb) : "0.00";
  el.kpiSlashSub.textContent =
    snap.slashedCount > 0 ? `Includes +${snap.slashedPoolBnb} BNB slashed bond` : "0.05 BNB griefer slash ready";
  el.kpiCappedSub.textContent = clr ? `${clr.cappedWhalesCount} large bids capped cleanly` : "Overflow BNB refunded cleanly";

  const ok = outcome ? Boolean(outcome.ok) : true;
  const status = outcome?.httpStatus || (ok ? 200 : 403);
  const isCommitOnly = snap.phase === "COMMIT";

  el.httpBadge.className = `http-pill ${status === 200 ? "http-200" : "http-403"}`;
  el.httpBadge.textContent = status === 200 ? "HTTP 200 OK" : "HTTP 403 BLOCKED";
  el.phaseTag.textContent = `PHASE: ${snap.phase}`;

  el.statusBanner.className = `status-banner ${!ok ? "is-blocked" : isCommitOnly ? "is-orange" : "is-ok"}`;
  el.statusPill.textContent = !ok
    ? outcome.errorCode
    : isCommitOnly
    ? "SEALED COMMIT PHASE"
    : "UNIFORM CLEARING FINALIZED";
  el.statusMsg.textContent =
    outcome?.message ||
    "All 6 bids are sealed with SHA-256 commitments — exact BNB budgets & limit prices stay completely invisible to MEV bots.";

  el.merkleTag.className = !ok ? "warn-tag" : "safe-tag";
  el.merkleTag.textContent = !ok ? "Tamper Rejected" : clr ? "Flap Curve Seeded" : "Amounts Concealed";

  el.checksGrid.innerHTML = `
    <span class="check-chip ${!ok ? "check-fail" : "check-pass"}">SHA-256: ${!ok ? "MISMATCH" : "PASS"}</span>
    <span class="check-chip check-pass">Whale Cap: 5%</span>
    <span class="check-chip ${snap.slashedCount > 0 ? "check-warn" : "check-pass"}">Slashed: ${snap.slashedCount}</span>`;

  let display;
  if (!ok) {
    display = {
      ok: false,
      httpStatus: 403,
      errorCode: outcome.errorCode,
      message: outcome.message,
      expectedCommit: shortHex(outcome.expectedCommit, 12, 8),
      computedCommit: shortHex(outcome.computedCommit, 12, 8),
    };
  } else if (clr) {
    display = {
      ok: true,
      phase: "CLEARED",
      uniformPriceMicroBnb: clr.uniformPriceMicroBnb,
      totalTokensSold: clr.totalTokensSold,
      totalSeedLiquidityBnb: clr.totalSeedLiquidityBnb,
      slashedGriefers: clr.slashedGriefersCount,
      slashedBondAddedBnb: clr.slashedPoolBnb,
      whalesCappedAt5Pct: clr.cappedWhalesCount,
      sniperCapturePct: 0,
      allocationMerkleRoot: shortHex(clr.allocationMerkleRoot, 12, 8),
    };
  } else {
    display = {
      ok: true,
      phase: "COMMIT",
      totalCommitted: snap.totalCommitted,
      visibleBidAmounts: 0,
      visibleLimitPrices: 0,
      sampleCommitHash: shortHex(snap.bids[0]?.commitHash, 14, 8),
      mevLeakage: "0 bytes (budgets sealed until reveal cutoff)",
    };
  }
  el.receiptPre.textContent = JSON.stringify(display, null, 2);

  renderPipelineSvg(snap, outcome);
  renderBidTable(snap);
}

function renderCodeBlock() {
  el.codeBlock.textContent = state.codeTab === "solidity" ? SOLIDITY_PREVIEW : buildFlapSdkSnippet();
}

async function runFullClearCycle() {
  await apiPost("/api/open-reveal", {}, () => state.localAuction.openRevealPhase());
  for (const spec of INITIAL_BID_SPECS.filter((s) => s.willReveal)) {
    await apiPost(
      "/api/reveal",
      { bidId: spec.id, bnbBudget: spec.bnbBudget, maxPriceMicroBnb: spec.maxPriceMicroBnb, salt: spec.salt },
      () => state.localAuction.revealBid({ bidId: spec.id, bnbBudget: spec.bnbBudget, maxPriceMicroBnb: spec.maxPriceMicroBnb, salt: spec.salt })
    );
  }
  return apiPost("/api/clear", {}, () => state.localAuction.finalizeUniformClearing());
}

async function runScenario(id) {
  const sc = LAUNCH_SCENARIOS[id];
  if (!sc) return;
  state.scenarioId = id;
  el.scenarioDesc.textContent = sc.description;

  el.scenarioButtons.querySelectorAll(".scenario-btn").forEach((b) => {
    const active = b.dataset.scenario === id;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-selected", String(active));
  });

  await apiPost("/api/reset", {}, () => state.localAuction.initDefault({ commitAll: true }));

  if (sc.mode === "bad_reveal") {
    await apiPost("/api/open-reveal", {}, () => state.localAuction.openRevealPhase());
    const spec = INITIAL_BID_SPECS[0];
    const bad = await apiPost(
      "/api/reveal",
      { bidId: spec.id, bnbBudget: spec.bnbBudget + 2.5, maxPriceMicroBnb: spec.maxPriceMicroBnb, salt: spec.salt },
      () =>
        state.localAuction.revealBid({
          bidId: spec.id,
          bnbBudget: spec.bnbBudget + 2.5,
          maxPriceMicroBnb: spec.maxPriceMicroBnb,
          salt: spec.salt,
        })
    );
    renderAll(bad);
  } else {
    const cleared = await runFullClearCycle();
    renderAll(cleared);
  }
}

el.scenarioButtons.addEventListener("click", (e) => {
  const btn = e.target.closest(".scenario-btn");
  if (!btn) return;
  runScenario(btn.dataset.scenario);
});

el.btnResetAuction.addEventListener("click", async () => {
  await runScenario(state.scenarioId);
  showToast("Reset SealedFlap launch auction");
});

el.btnShowCommitPrivacy.addEventListener("click", async () => {
  await apiPost("/api/reset", {}, () => state.localAuction.initDefault({ commitAll: true }));
  renderAll({
    ok: true,
    httpStatus: 200,
    message: "Commit Phase active: 6 bids sealed with SHA-256 hashes — exact BNB budgets & limit prices are invisible to BSC MEV snipers.",
  });
});

el.btnTestTamper.addEventListener("click", () => runScenario("sniper_mismatch"));

el.btnAddAndClear.addEventListener("click", async () => {
  await apiPost("/api/reset", {}, () => state.localAuction.initDefault({ commitAll: true }));
  const custom = {
    buyer: "0x7777A2f4008B1eD44821a0F982C4A2E118a777",
    tag: el.inputBidTag.value.trim() || "Custom Retail Buyer",
    bnbBudget: Number(el.inputBidBnb.value),
    maxPriceMicroBnb: Number(el.inputBidPrice.value),
    salt: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
  };
  const added = await apiPost("/api/commit", custom, () => state.localAuction.submitCommit(custom));
  if (!added.ok) {
    renderAll(added);
    return;
  }
  await apiPost("/api/open-reveal", {}, () => state.localAuction.openRevealPhase());
  await apiPost(
    "/api/reveal",
    { bidId: added.bid.id, bnbBudget: custom.bnbBudget, maxPriceMicroBnb: custom.maxPriceMicroBnb, salt: custom.salt },
    () =>
      state.localAuction.revealBid({
        bidId: added.bid.id,
        bnbBudget: custom.bnbBudget,
        maxPriceMicroBnb: custom.maxPriceMicroBnb,
        salt: custom.salt,
      })
  );
  for (const spec of INITIAL_BID_SPECS.filter((s) => s.willReveal)) {
    await apiPost(
      "/api/reveal",
      { bidId: spec.id, bnbBudget: spec.bnbBudget, maxPriceMicroBnb: spec.maxPriceMicroBnb, salt: spec.salt },
      () => state.localAuction.revealBid({ bidId: spec.id, bnbBudget: spec.bnbBudget, maxPriceMicroBnb: spec.maxPriceMicroBnb, salt: spec.salt })
    );
  }
  const cleared = await apiPost("/api/clear", {}, () => state.localAuction.finalizeUniformClearing());
  renderAll(cleared);
});

el.tabSolidity.addEventListener("click", () => {
  state.codeTab = "solidity";
  el.tabSolidity.classList.add("is-active");
  el.tabSdk.classList.remove("is-active");
  renderCodeBlock();
});

el.tabSdk.addEventListener("click", () => {
  state.codeTab = "sdk";
  el.tabSdk.classList.add("is-active");
  el.tabSolidity.classList.remove("is-active");
  renderCodeBlock();
});

el.btnCopyCode.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(el.codeBlock.textContent);
    showToast("Copied SealedFlap code");
  } catch {
    showToast("Code ready to copy");
  }
});

async function init() {
  renderCodeBlock();
  await detectServer();
  await runScenario("fair_uniform_clear");
}

init();
