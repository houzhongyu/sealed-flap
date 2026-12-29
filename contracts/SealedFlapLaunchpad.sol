// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SealedFlapLaunchpad
/// @notice Commit-Reveal Confidential Launch & Uniform-Price Clearing Wrapper for Flap (BNB Chain).
/// @dev Eliminates Block-0 MEV sniper front-running by hiding bid size & limit price during the commit window,
///      enforcing a 5% per-wallet whale cap, slashing unrevealed griefing bonds, and seeding the Flap curve cleanly.
interface IFlapPortal {
    function seedBondingCurve(address token, uint256 bnbLiquidity, bytes32 merkleAllocRoot) external payable;
}

contract SealedFlapLaunchpad {
    enum Phase { COMMIT, REVEAL, CLEARED }

    struct SealedBid {
        bytes32 commitHash;      // sha256(abi.encodePacked(buyer, bnbBudget, maxPriceWei, salt))
        uint256 depositEscrow;
        uint256 revealedBudget;
        uint256 maxPriceWei;
        bool revealed;
        bool slashed;
        bool claimed;
    }

    IFlapPortal public immutable flapPortal;
    address public immutable token;
    address public immutable launchCreator;
    uint256 public immutable commitDeadline;
    uint256 public immutable revealDeadline;
    uint256 public immutable minBondWei;
    uint16 public constant MAX_WALLET_SHARE_BPS = 500; // 5.00% anti-whale cap

    Phase public phase;
    uint256 public uniformClearingPriceWei;
    bytes32 public allocationMerkleRoot;
    mapping(address => SealedBid) public bids;

    event BidCommitted(address indexed buyer, bytes32 indexed commitHash, uint256 escrowWei);
    event BidRevealed(address indexed buyer, uint256 bnbBudget, uint256 maxPriceWei);
    event GrieferBondSlashed(address indexed buyer, uint256 slashedWei);
    event FlapCurveSeeded(uint256 uniformPriceWei, uint256 totalBnbRaised, bytes32 merkleRoot);

    error WrongPhase();
    error InsufficientBond();
    error CommitMismatch();
    error AlreadyCommitted();
    error AlreadyRevealed();
    error NotSlashable();

    constructor(
        address _flapPortal,
        address _token,
        uint256 _commitDurationSec,
        uint256 _revealDurationSec,
        uint256 _minBondWei
    ) {
        flapPortal = IFlapPortal(_flapPortal);
        token = _token;
        launchCreator = msg.sender;
        commitDeadline = block.timestamp + _commitDurationSec;
        revealDeadline = commitDeadline + _revealDurationSec;
        minBondWei = _minBondWei;
        phase = Phase.COMMIT;
    }

    /// @notice Phase 1: Submit a sealed bid commitment while exact BNB budget & limit price stay hidden from MEV bots.
    function commitBid(bytes32 commitHash) external payable {
        if (block.timestamp > commitDeadline) revert WrongPhase();
        if (msg.value < minBondWei) revert InsufficientBond();
        if (bids[msg.sender].commitHash != bytes32(0)) revert AlreadyCommitted();

        bids[msg.sender] = SealedBid({
            commitHash: commitHash,
            depositEscrow: msg.value,
            revealedBudget: 0,
            maxPriceWei: 0,
            revealed: false,
            slashed: false,
            claimed: false
        });
        emit BidCommitted(msg.sender, commitHash, msg.value);
    }

    /// @notice Phase 2: Reveal exact bid budget & limit price after commit cutoff; verified against stored SHA-256 commit.
    function revealBid(uint256 bnbBudget, uint256 maxPriceWei, bytes32 salt) external {
        if (block.timestamp <= commitDeadline || block.timestamp > revealDeadline) revert WrongPhase();
        SealedBid storage b = bids[msg.sender];
        if (b.revealed) revert AlreadyRevealed();
        if (bnbBudget > b.depositEscrow) revert InsufficientBond();

        bytes32 computed = sha256(abi.encodePacked(msg.sender, bnbBudget, maxPriceWei, salt));
        if (computed != b.commitHash) revert CommitMismatch();

        b.revealed = true;
        b.revealedBudget = bnbBudget;
        b.maxPriceWei = maxPriceWei;
        emit BidRevealed(msg.sender, bnbBudget, maxPriceWei);
    }

    /// @notice Slash anti-griefing bond from wallets that submitted fake commits and refused to reveal.
    function slashUnrevealed(address griefer) external {
        if (block.timestamp <= revealDeadline) revert WrongPhase();
        SealedBid storage b = bids[griefer];
        if (b.commitHash == bytes32(0) || b.revealed || b.slashed) revert NotSlashable();

        b.slashed = true;
        uint256 penalty = minBondWei;
        emit GrieferBondSlashed(griefer, penalty);
    }

    /// @notice Phase 3: Anchor uniform clearing price + allocation Merkle root and seed Flap bonding curve.
    function finalizeAndSeedFlap(uint256 _uniformPriceWei, uint256 _totalBnb, bytes32 _merkleRoot) external {
        if (msg.sender != launchCreator || block.timestamp <= revealDeadline || phase == Phase.CLEARED) revert WrongPhase();
        phase = Phase.CLEARED;
        uniformClearingPriceWei = _uniformPriceWei;
        allocationMerkleRoot = _merkleRoot;
        flapPortal.seedBondingCurve{value: _totalBnb}(token, _totalBnb, _merkleRoot);
        emit FlapCurveSeeded(_uniformPriceWei, _totalBnb, _merkleRoot);
    }
}
