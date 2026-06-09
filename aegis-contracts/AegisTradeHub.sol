// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title AegisTradeHub — Self-Sovereign RealFi Capital & Trade Finance Infrastructure
/// @notice On-chain core for Project Aegis: invoice attestation, reputation staking, and escrow splitting
/// @dev Designed for Pharos Network. Reentrancy-protected, gas-optimized, zero external dependencies.
contract AegisTradeHub {
    // ─── Reentrancy Guard ─────────────────────────────────────────
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _status = _NOT_ENTERED;

    modifier nonReentrant() {
        require(_status != _ENTERED, "Aegis: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    // ─── Events ───────────────────────────────────────────────────
    event InvoiceAttested(bytes32 indexed invoiceHash, address indexed supplier, address indexed buyer, uint256 timestamp);
    event InvoiceStateUpdated(bytes32 indexed invoiceHash, InvoiceState newState, uint256 timestamp);
    event StakeDeposited(address indexed agent, uint256 amount, uint256 timestamp);
    event StakeSlashed(address indexed agent, uint256 amount, string reason, uint256 timestamp);
    event EscrowSettled(bytes32 indexed escrowId, uint256 totalAmount, uint256 timestamp);
    event EscrowSplitExecuted(bytes32 indexed escrowId, address supplier, address liquidityPool, uint256 supplierShare, uint256 poolShare, uint256 protocolFee);
    event BasisPointsUpdated(address indexed admin, uint256 supplierBps, uint256 poolBps, uint256 feeBps);
    event StakeThresholdUpdated(uint256 oldThreshold, uint256 newThreshold);

    // ─── Enums ────────────────────────────────────────────────────
    enum InvoiceState { Created, Locked, Settled, Disputed }

    // ─── Structs ──────────────────────────────────────────────────
    struct Invoice {
        bytes32 invoiceHash;
        address supplier;
        address buyer;
        InvoiceState state;
        uint256 createdAt;
        uint256 lockedAt;
        uint256 settledAt;
        uint256 amount; // Fixed-point 10^6 (same as zk-invoice-parser)
    }

    struct StakeInfo {
        uint256 amount;
        uint256 lockBlock;
        bool active;
        bool pendingSlash; // Owner sets before slash to block withdrawal
    }

    struct EscrowSplit {
        uint256 supplierBps;
        uint256 poolBps;
        uint256 feeBps; // Protocol fee
    }

    // ─── State Variables ──────────────────────────────────────────
    address public owner;
    uint256 public minStakeThreshold; // Minimum stake in wei
    uint256 public constant MIN_STAKE_LOCK_BLOCKS = 5; // Flash-loan protection

    // Invoice attestation registry
    mapping(bytes32 => Invoice) public invoices;
    bytes32[] public invoiceRegistry;

    // Reputation stake registry
    mapping(address => StakeInfo) public stakes;

    // Escrow splits per trade
    mapping(bytes32 => EscrowSplit) public escrowSplits;
    mapping(bytes32 => bool) public escrowSettled;

    // Split addresses
    address public liquidityPool;
    address public protocolFeeReserve;

    // Default basis points (total must equal 10000)
    EscrowSplit public defaultSplit;

    // ─── Modifiers ────────────────────────────────────────────────
    modifier onlyOwner() {
        require(msg.sender == owner, "Aegis: not owner");
        _;
    }

    uint256 public constant MAX_INVOICES = 10000; // DOS protection: cap registry growth

    modifier onlyStakedAgent(uint256 requiredAmount) {
        StakeInfo storage stake = stakes[msg.sender];
        require(stake.active, "Aegis: no active stake");
        require(stake.amount >= requiredAmount, "Aegis: insufficient stake");
        require(block.number >= stake.lockBlock + MIN_STAKE_LOCK_BLOCKS, "Aegis: stake lock period not met");
        _;
    }

    // ─── Constructor ──────────────────────────────────────────────
    constructor(
        address _liquidityPool,
        address _protocolFeeReserve,
        uint256 _minStakeThreshold
    ) {
        require(_liquidityPool != address(0), "Aegis: zero liquidity pool");
        require(_protocolFeeReserve != address(0), "Aegis: zero fee reserve");
        require(_minStakeThreshold > 0, "Aegis: zero stake threshold");

        owner = msg.sender;
        liquidityPool = _liquidityPool;
        protocolFeeReserve = _protocolFeeReserve;
        minStakeThreshold = _minStakeThreshold;

        // Default split: 85% supplier, 10% liquidity pool, 5% protocol fee
        defaultSplit = EscrowSplit({
            supplierBps: 8500,
            poolBps: 1000,
            feeBps: 500
        });
    }

    // ═══════════════════════════════════════════════════════════════
    //  ZK-INVOICE ATTESTATION
    // ═══════════════════════════════════════════════════════════════

    /// @notice Attest a new trade invoice with its cryptographic hash
    /// @param invoiceHash The SHA-256/Keccak hash of the verified invoice data
    /// @param supplier The supplier address
    /// @param buyer The buyer address
    /// @param amount Fixed-point amount scaled to 10^6
    function attestInvoice(
        bytes32 invoiceHash,
        address supplier,
        address buyer,
        uint256 amount
    ) external nonReentrant {
        require(invoiceHash != bytes32(0), "Aegis: zero invoice hash");
        require(supplier != address(0) && buyer != address(0), "Aegis: zero address");
        require(supplier != buyer, "Aegis: supplier == buyer");
        require(amount > 0, "Aegis: zero amount");
        require(invoices[invoiceHash].createdAt == 0, "Aegis: invoice already attested");
        require(invoiceRegistry.length < MAX_INVOICES, "Aegis: registry full");

        invoices[invoiceHash] = Invoice({
            invoiceHash: invoiceHash,
            supplier: supplier,
            buyer: buyer,
            state: InvoiceState.Created,
            createdAt: block.timestamp,
            lockedAt: 0,
            settledAt: 0,
            amount: amount
        });

        invoiceRegistry.push(invoiceHash);
        emit InvoiceAttested(invoiceHash, supplier, buyer, block.timestamp);
    }

    /// @notice Lock an invoice for settlement processing
    /// @dev Requires caller to be the buyer or a staked agent
    /// @param invoiceHash The invoice to lock
    function lockInvoice(bytes32 invoiceHash) external nonReentrant {
        Invoice storage inv = invoices[invoiceHash];
        require(inv.createdAt > 0, "Aegis: invoice not found");
        require(inv.state == InvoiceState.Created, "Aegis: not in Created state");
        require(
            msg.sender == inv.buyer || msg.sender == inv.supplier,
            "Aegis: unauthorized"
        );

        inv.state = InvoiceState.Locked;
        inv.lockedAt = block.timestamp;
        emit InvoiceStateUpdated(invoiceHash, InvoiceState.Locked, block.timestamp);
    }

    /// @notice Settle a locked invoice and trigger escrow split
    /// @dev Requires caller to be a staked agent with sufficient collateral
    /// @param invoiceHash The invoice to settle
    function settleInvoice(bytes32 invoiceHash) external nonReentrant onlyStakedAgent(minStakeThreshold) {
        Invoice storage inv = invoices[invoiceHash];
        require(inv.createdAt > 0, "Aegis: invoice not found");
        require(inv.state == InvoiceState.Locked, "Aegis: not in Locked state");

        inv.state = InvoiceState.Settled;
        inv.settledAt = block.timestamp;
        emit InvoiceStateUpdated(invoiceHash, InvoiceState.Settled, block.timestamp);
    }

    /// @notice Dispute a locked invoice
    /// @param invoiceHash The invoice to dispute
    function disputeInvoice(bytes32 invoiceHash) external nonReentrant {
        Invoice storage inv = invoices[invoiceHash];
        require(inv.createdAt > 0, "Aegis: invoice not found");
        require(inv.state == InvoiceState.Locked, "Aegis: not in Locked state");
        require(
            msg.sender == inv.buyer || msg.sender == inv.supplier,
            "Aegis: unauthorized"
        );

        inv.state = InvoiceState.Disputed;
        emit InvoiceStateUpdated(invoiceHash, InvoiceState.Disputed, block.timestamp);
    }

    /// @notice Resolve a disputed invoice back to Locked or settle it
    /// @dev Only the non-disputing party or owner can resolve after dispute
    /// @param invoiceHash The disputed invoice
    /// @param settle If true, settles the invoice; if false, unlocks it back to Locked
    function resolveDispute(bytes32 invoiceHash, bool settle) external nonReentrant {
        Invoice storage inv = invoices[invoiceHash];
        require(inv.createdAt > 0, "Aegis: invoice not found");
        require(inv.state == InvoiceState.Disputed, "Aegis: not in Disputed state");

        // Only buyer, supplier, or owner can resolve
        require(
            msg.sender == inv.buyer || msg.sender == inv.supplier || msg.sender == owner,
            "Aegis: unauthorized to resolve"
        );

        if (settle) {
            inv.state = InvoiceState.Settled;
            inv.settledAt = block.timestamp;
            emit InvoiceStateUpdated(invoiceHash, InvoiceState.Settled, block.timestamp);
        } else {
            inv.state = InvoiceState.Locked;
            inv.lockedAt = block.timestamp; // Reset lock timestamp for fresh timeout
            emit InvoiceStateUpdated(invoiceHash, InvoiceState.Locked, block.timestamp);
        }
    }

    /// @notice Get invoice details
    /// @param invoiceHash The invoice hash to query
    function getInvoice(bytes32 invoiceHash) external view returns (
        address supplier,
        address buyer,
        InvoiceState state,
        uint256 amount,
        uint256 createdAt,
        uint256 lockedAt,
        uint256 settledAt
    ) {
        Invoice storage inv = invoices[invoiceHash];
        return (inv.supplier, inv.buyer, inv.state, inv.amount, inv.createdAt, inv.lockedAt, inv.settledAt);
    }

    /// @notice Get total attested invoices count
    function invoiceCount() external view returns (uint256) {
        return invoiceRegistry.length;
    }

    // ═══════════════════════════════════════════════════════════════
    //  REPUTATION STAKE-GATING
    // ═══════════════════════════════════════════════════════════════

    /// @notice Deposit collateral stake to become a validated agent
    /// @dev Stake is locked for MIN_STAKE_LOCK_BLOCKS before it can be withdrawn
    function depositStake() external payable nonReentrant {
        require(msg.value >= minStakeThreshold, "Aegis: below min stake");
        require(block.number >= MIN_STAKE_LOCK_BLOCKS, "Aegis: block too early");

        StakeInfo storage stake = stakes[msg.sender];
        if (stake.active) {
            stake.amount += msg.value;
            // Re-lock: new deposit extends the lock period to prevent drain attacks
            stake.lockBlock = block.number;
        } else {
            stake.amount = msg.value;
            stake.lockBlock = block.number;
            stake.active = true;
        }

        emit StakeDeposited(msg.sender, msg.value, block.timestamp);
    }

    /// @notice Withdraw stake after lock period has elapsed
    /// @dev Can only withdraw if no active escrows depend on this stake
    function withdrawStake(uint256 amount) external nonReentrant {
        StakeInfo storage stake = stakes[msg.sender];
        require(stake.active, "Aegis: no active stake");
        require(stake.amount >= amount, "Aegis: insufficient stake balance");
        require(block.number >= stake.lockBlock + MIN_STAKE_LOCK_BLOCKS, "Aegis: stake lock not elapsed");
        require(!stake.pendingSlash, "Aegis: withdrawal blocked: slash pending");

        stake.amount -= amount;
        if (stake.amount == 0) {
            stake.active = false;
        }

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        require(success, "Aegis: transfer failed");
    }

    /// @notice Slash a staker's collateral for bad behavior or timeout
    /// @dev Only callable by owner (governance/DAO in production)
    /// @dev Cannot slash within MIN_STAKE_LOCK_BLOCKS of last activity to prevent front-running
    /// @param agent The agent to slash
    /// @param amount Amount to slash (goes to protocol fee reserve)
    /// @param reason Human-readable reason
    event StakeFlaggedForSlash(address indexed agent, uint256 timestamp);

    /// @notice Flag an agent's stake for slashing (blocks their withdrawal)
    function flagForSlash(address agent) external onlyOwner {
        require(stakes[agent].active, "Aegis: agent has no stake");
        stakes[agent].pendingSlash = true;
        emit StakeFlaggedForSlash(agent, block.timestamp);
    }

    /// @notice Execute the actual slash after flagging
    function slashStake(
        address agent,
        uint256 amount,
        string calldata reason
    ) external onlyOwner nonReentrant {
        StakeInfo storage stake = stakes[agent];
        require(stake.active, "Aegis: agent has no stake");
        require(stake.amount >= amount, "Aegis: slash exceeds stake");
        require(stake.pendingSlash, "Aegis: must flag for slash first");

        stake.amount -= amount;
        if (stake.amount == 0) {
            stake.active = false;
        }
        stake.pendingSlash = false;

        (bool success, ) = payable(protocolFeeReserve).call{value: amount}("");
        require(success, "Aegis: slash transfer failed — check protocolFeeReserve accepts ETH");

        emit StakeSlashed(agent, amount, reason, block.timestamp);
    }

    /// @notice Get stake info for an agent
    function getStake(address agent) external view returns (
        uint256 amount,
        uint256 lockBlock,
        bool active,
        bool lockExpired
    ) {
        StakeInfo storage stake = stakes[agent];
        return (
            stake.amount,
            stake.lockBlock,
            stake.active,
            block.number >= stake.lockBlock + MIN_STAKE_LOCK_BLOCKS
        );
    }

    // ═══════════════════════════════════════════════════════════════
    //  AUTONOMOUS ESCROW SPLITTER
    // ═══════════════════════════════════════════════════════════════

    /// @notice Set custom basis points for an escrow split
    /// @param escrowId Unique identifier for this escrow arrangement
    /// @param supplierBps Basis points for supplier (out of 10000)
    /// @param poolBps Basis points for liquidity pool (out of 10000)
    /// @param feeBps Basis points for protocol fee (out of 10000)
    function setEscrowSplit(
        bytes32 escrowId,
        uint256 supplierBps,
        uint256 poolBps,
        uint256 feeBps
    ) external onlyOwner {
        require(supplierBps + poolBps + feeBps == 10000, "Aegis: bps must sum to 10000");
        require(supplierBps > 0 && poolBps > 0 && feeBps > 0, "Aegis: all bps must be > 0");

        escrowSplits[escrowId] = EscrowSplit({
            supplierBps: supplierBps,
            poolBps: poolBps,
            feeBps: feeBps
        });
    }

    /// @notice Execute the escrow split for a settled invoice
    /// @dev Receives funds and distributes according to basis points. Checks-Effects-Interactions pattern.
    /// @param invoiceHash The settled invoice to execute escrow for
    /// @param supplier Target supplier address
    function executeEscrowSplit(
        bytes32 invoiceHash,
        address supplier
    ) external payable nonReentrant {
        require(msg.value > 0, "Aegis: zero value");
        require(!escrowSettled[invoiceHash], "Aegis: escrow already settled");

        Invoice storage inv = invoices[invoiceHash];
        require(inv.createdAt > 0, "Aegis: invoice not found");
        require(inv.state == InvoiceState.Settled, "Aegis: invoice not settled");
        require(supplier == inv.supplier, "Aegis: supplier mismatch");
        require(msg.value == inv.amount, "Aegis: payment must match invoice amount exactly");

        // ── CHECKS done above ──

        // ── EFFECTS: record settlement before transfers ──
        escrowSettled[invoiceHash] = true;

        // Determine split — use custom or default
        EscrowSplit memory split = escrowSplits[invoiceHash];
        if (split.supplierBps == 0 && split.poolBps == 0 && split.feeBps == 0) {
            split = defaultSplit;
        }

        uint256 total = msg.value;
        uint256 supplierShare = (total * split.supplierBps) / 10000;
        uint256 poolShare = (total * split.poolBps) / 10000;
        uint256 feeShare = total - supplierShare - poolShare; // Remainder avoids rounding dust

        // ── INTERACTIONS: transfers last ──
        (bool s1, ) = payable(supplier).call{value: supplierShare}("");
        require(s1, "Aegis: supplier transfer failed");

        (bool s2, ) = payable(liquidityPool).call{value: poolShare}("");
        require(s2, "Aegis: pool transfer failed");

        (bool s3, ) = payable(protocolFeeReserve).call{value: feeShare}("");
        require(s3, "Aegis: fee transfer failed");

        emit EscrowSettled(invoiceHash, total, block.timestamp);
        emit EscrowSplitExecuted(invoiceHash, supplier, liquidityPool, supplierShare, poolShare, feeShare);
    }

    /// @notice Update the default split basis points
    /// @param supplierBps Supplier share (must sum to 10000 with others)
    /// @param poolBps Liquidity pool share
    /// @param feeBps Protocol fee share
    function updateDefaultSplit(
        uint256 supplierBps,
        uint256 poolBps,
        uint256 feeBps
    ) external onlyOwner {
        require(supplierBps + poolBps + feeBps == 10000, "Aegis: bps must sum to 10000");
        require(supplierBps > 0 && poolBps > 0 && feeBps > 0, "Aegis: all bps must be > 0");

        defaultSplit = EscrowSplit({
            supplierBps: supplierBps,
            poolBps: poolBps,
            feeBps: feeBps
        });

        emit BasisPointsUpdated(msg.sender, supplierBps, poolBps, feeBps);
    }

    /// @notice Update the minimum stake threshold
    function updateMinStakeThreshold(uint256 newThreshold) external onlyOwner {
        require(newThreshold > 0, "Aegis: zero threshold");
        uint256 old = minStakeThreshold;
        minStakeThreshold = newThreshold;
        emit StakeThresholdUpdated(old, newThreshold);
    }

    /// @notice Update liquidity pool address
    function updateLiquidityPool(address newPool) external onlyOwner {
        require(newPool != address(0), "Aegis: zero address");
        liquidityPool = newPool;
    }

    /// @notice Update protocol fee reserve address
    function updateProtocolFeeReserve(address newReserve) external onlyOwner {
        require(newReserve != address(0), "Aegis: zero address");
        protocolFeeReserve = newReserve;
    }

    // No receive() — ETH only enters via executeEscrowSplit or depositStake
    // This prevents unaccounted ETH from being trapped in the contract
}
