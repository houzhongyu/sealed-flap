# SealedFlap — Anti-Sniper Commit-Reveal Confidential Launch & Uniform Clearing for Flap

**Built for the BNB Chain Privacy Hackathon — Flap Track**

Public bonding-curve token launches on BNB Smart Chain routinely suffer from **Block-0 MEV snipers**: bots monitor the public mempool, front-run early community buyers in the same block, grab up to `44%` of initial supply at floor price, and dump seconds later.

**SealedFlap** pairs **Flap's programmable bonding-curve launch infrastructure** with a **3-phase Commit-Reveal Confidential Auction**:

- **Live Demo (GitHub Pages)**: https://houzhongyu.github.io/sealed-flap/
- **License**: MIT

---

## How SealedFlap Works

1. **Phase 1 — Sealed Commit Window**: Buyers submit a SHA-256 commitment `H(buyer, bnbBudget, maxPrice, salt)` plus a minimum `0.05 BNB` anti-griefing bond. Exact bid sizes and limit prices remain **100% hidden** from MEV searchers and copy-traders.
2. **Phase 2 — SHA-256 Reveal & Tamper Protection**: After commit cutoff, buyers reveal their parameters. Any tampered budget or price fails hash verification (`HTTP 403 ERR_COMMIT_MISMATCH`), while unrevealed griefing commits have their `0.05 BNB` bond slashed directly into the Flap community liquidity pool.
3. **Phase 3 — Uniform-Price Clearing & 5% Anti-Whale Cap**: All valid bids clear at one fair uniform price with a strict **5% per-wallet cap (`500,000` tokens)**—automatically refunding oversized whale overflow BNB and seeding the Flap bonding curve with an allocation Merkle claim root (`0%` Block-0 sniper extraction).

---

## Interface Walkthrough

### 1. Uniform-Price Clearing (`0%` Sniper Capture, 5% Anti-Whale Cap, Slashed Griefer Bond)
![SealedFlap Uniform Clearing](screenshots/01-uniform-clearing.png)

### 2. Tampered Reveal Blocked (`HTTP 403 ERR_COMMIT_MISMATCH`)
![SealedFlap Forged Reveal Guard](screenshots/02-forged-reveal-403.png)

### 3. Sealed Allocation Ledger, MEV Comparison & `SealedFlapLaunchpad.sol`
![SealedFlap Ledger and Solidity](screenshots/03-ledger-solidity.png)

---

## Quick Start (Zero External Dependencies)

Requires **Node.js 20+**.

```bash
# Run automated unit + live HTTP server integration tests (6/6 PASS)
node --test tests/sealed-flap.test.mjs

# Launch local SealedFlap verification server + workbench UI
PORT=8557 node server.mjs
```
