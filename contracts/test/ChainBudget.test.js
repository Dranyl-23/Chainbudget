import { expect } from "chai";
import hardhat from "hardhat";
import { createRequire } from "module";
const { ethers } = hardhat;
const require = createRequire(import.meta.url);
const {
  buildApprovalDomain,
  buildApprovalTypedData,
  APPROVAL_TYPES,
} = require("../../backend/src/utils/eip712.js");

describe("ChainBudget System Suite", function () {
  let chainBudget, dao, sbt;
  let owner, relayer, approver1, approver2, approver3, nonApprover, supplier;

  async function approveAndExecute(txId) {
    await chainBudget.connect(approver1).submitApproval(txId);
    await chainBudget.connect(approver2).submitApproval(txId);
    await chainBudget.connect(relayer).executeTransaction(txId);
  }

  beforeEach(async function () {
    [owner, relayer, approver1, approver2, approver3, nonApprover, supplier] =
      await ethers.getSigners();

    // 1. Deploy ChainBudget Vault (Safe = owner, backend automation = relayer)
    const ChainBudget = await ethers.getContractFactory("ChainBudget");
    chainBudget = await ChainBudget.deploy(
      [approver1.address, approver2.address, approver3.address],
      2, // 2-of-3 threshold
      owner.address,
      relayer.address
    );
    await chainBudget.waitForDeployment();

    // 2. Deploy DAO (quorum = 2, Safe = owner, maxExecutionValue = 5 ETH)
    const ChainBudgetDAO = await ethers.getContractFactory("ChainBudgetDAO");
    dao = await ChainBudgetDAO.deploy(2, owner.address, ethers.parseEther("5.0"));
    await dao.waitForDeployment();

    // 3. Deploy MembershipSBT (Safe = owner, backend automation = relayer)
    const MembershipSBT = await ethers.getContractFactory("MembershipSBT");
    sbt = await MembershipSBT.deploy(owner.address, relayer.address);
    await sbt.waitForDeployment();
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 1. Ownership & Two-Step Transfer
  // ──────────────────────────────────────────────────────────────────────────
  describe("Two-Step Ownership Transfer (Ownable2Step)", function () {
    it("Should set the initial owner and relayer", async function () {
      expect(await chainBudget.owner()).to.equal(owner.address);
      expect(await chainBudget.relayer()).to.equal(relayer.address);
    });

    it("Should require pending owner to accept ownership", async function () {
      await chainBudget.transferOwnership(approver1.address);
      expect(await chainBudget.pendingOwner()).to.equal(approver1.address);
      expect(await chainBudget.owner()).to.equal(owner.address);

      await expect(
        chainBudget.connect(nonApprover).acceptOwnership()
      ).to.be.revertedWithCustomError(chainBudget, "OwnableUnauthorizedAccount");

      await chainBudget.connect(approver1).acceptOwnership();
      expect(await chainBudget.owner()).to.equal(approver1.address);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 2. Emergency Pause & Controls (Pausable)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Emergency Pause (Pausable)", function () {
    it("Should allow owner to pause and unpause new recordings", async function () {
      expect(await chainBudget.paused()).to.be.false;

      await chainBudget.pause();
      expect(await chainBudget.paused()).to.be.true;

      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("test-payload-paused"));
      await expect(
        chainBudget.connect(relayer).recordTransaction(dataHash, 1000, supplier.address, false, false)
      ).to.be.revertedWithCustomError(chainBudget, "EnforcedPause");

      await chainBudget.unpause();
      expect(await chainBudget.paused()).to.be.false;
    });

    it("Should reject non-owner (including relayer) pause attempts", async function () {
      await expect(
        chainBudget.connect(nonApprover).pause()
      ).to.be.revertedWithCustomError(chainBudget, "OwnableUnauthorizedAccount");
      await expect(
        chainBudget.connect(relayer).pause()
      ).to.be.revertedWithCustomError(chainBudget, "OwnableUnauthorizedAccount");
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 3. Transactions & 2-of-N Approval (C-05 / D-2)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Multi-Sig & Transaction Recording (D-2 / C-05)", function () {
    it("Should NEVER auto-approve any transaction recorded by relayer — requires approver threshold", async function () {
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("low-val"));
      await chainBudget.connect(relayer).recordTransaction(dataHash, 1000, supplier.address, false, false);

      let txn = await chainBudget.getTransaction(1);
      expect(txn.isApproved).to.be.false;
      expect(txn.requiredApprovalsSnapshot).to.equal(2n);
      expect(txn.to).to.equal(supplier.address);

      // Relayer cannot execute before approvers sign off
      await expect(
        chainBudget.connect(relayer).executeTransaction(1)
      ).to.be.revertedWith("ChainBudget: transaction not approved yet");

      await chainBudget.connect(approver1).submitApproval(1);
      await chainBudget.connect(approver2).submitApproval(1);
      txn = await chainBudget.getTransaction(1);
      expect(txn.isApproved).to.be.true;
    });

    it("Should require 2 approvals for high-value transaction", async function () {
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("high-val"));
      await chainBudget.connect(relayer).recordTransaction(dataHash, 50000, supplier.address, true, false);

      let txn = await chainBudget.getTransaction(1);
      expect(txn.isApproved).to.be.false;

      await chainBudget.connect(approver1).submitApproval(1);
      txn = await chainBudget.getTransaction(1);
      expect(txn.isApproved).to.be.false;

      await chainBudget.connect(approver2).submitApproval(1);
      txn = await chainBudget.getTransaction(1);
      expect(txn.isApproved).to.be.true;
    });

    it("Should prevent duplicate voting by the same approver", async function () {
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("double-vote"));
      await chainBudget.connect(relayer).recordTransaction(dataHash, 50000, supplier.address, true, false);

      await chainBudget.connect(approver1).submitApproval(1);
      await expect(
        chainBudget.connect(approver1).submitApproval(1)
      ).to.be.revertedWith("ChainBudget: already approved");
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 4. Soulbound Token (Multi-Organization Support)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Multi-Organization Soulbound Tokens (MembershipSBT)", function () {
    it("Should allow relayer to mint SBTs for multiple different organizations", async function () {
      await sbt.connect(relayer).mintMembership(approver1.address, "org-alpha");
      expect(await sbt.isMemberOf(approver1.address, "org-alpha")).to.be.true;

      await sbt.connect(relayer).mintMembership(approver1.address, "org-beta");
      expect(await sbt.isMemberOf(approver1.address, "org-beta")).to.be.true;

      expect(await sbt.balanceOf(approver1.address)).to.equal(2);
    });

    it("Should prevent duplicate SBT minting for the same organization", async function () {
      await sbt.connect(relayer).mintMembership(approver1.address, "org-alpha");
      await expect(
        sbt.connect(relayer).mintMembership(approver1.address, "org-alpha")
      ).to.be.revertedWith("MembershipSBT: user already holds SBT for this organization");
    });

    it("Should block transfers between users (Soulbound)", async function () {
      await sbt.connect(relayer).mintMembership(approver1.address, "org-alpha");
      await expect(
        sbt.connect(approver1).transferFrom(approver1.address, approver2.address, 0)
      ).to.be.revertedWith("MembershipSBT: This token is soulbound and cannot be transferred.");
    });

    it("Should return valid Base64-encoded JSON metadata and SVG in tokenURI (SC-02)", async function () {
      await sbt.connect(relayer).mintMembership(approver1.address, "org-alpha");
      const uri = await sbt.tokenURI(0);
      expect(uri).to.match(/^data:application\/json;base64,/);
      const b64Json = uri.replace("data:application/json;base64,", "");
      const parsed = JSON.parse(Buffer.from(b64Json, "base64").toString("utf8"));
      expect(parsed.name).to.equal("ChainBudget Membership #0");
      expect(parsed.image).to.match(/^data:image\/svg\+xml;base64,/);
      const svg = Buffer.from(
        parsed.image.replace("data:image/svg+xml;base64,", ""),
        "base64"
      ).toString("utf8");
      expect(svg).to.include("<svg");
      expect(svg).to.include("org-alpha");
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 5. DAO Proposal Lifecycle, Quorum & 24h Execution Delay (D-3 / M-19)
  // ──────────────────────────────────────────────────────────────────────────
  describe("DAO Proposal Governance & Quorum (D-3 / M-19)", function () {
    beforeEach(async function () {
      await dao.addMember(approver1.address);
      await dao.addMember(approver2.address);
      await dao.addMember(approver3.address);
    });

    it("Should create a proposal and enforce voting period, quorum, and 24h execution delay", async function () {
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("dao-proposal-1"));
      await dao.connect(approver1).createProposal("Buy Equipment", dataHash, 3600);

      await dao.connect(approver1).castVote(1, true);
      await dao.connect(approver2).castVote(1, true);

      // Before voting ends
      await expect(dao.executeProposal(1)).to.be.revertedWith("DAO: voting still active");

      // After voting ends, still within 24h execution delay
      await ethers.provider.send("evm_increaseTime", [3601]);
      await ethers.provider.send("evm_mine");
      await expect(dao.executeProposal(1)).to.be.revertedWith("DAO: execution delay active");

      // After 24h execution delay passes
      await ethers.provider.send("evm_increaseTime", [24 * 3600]);
      await ethers.provider.send("evm_mine");

      await dao.executeProposal(1);
      const prop = await dao.getProposal(1);
      expect(prop.executed).to.be.true;
      expect(prop.passed).to.be.true;
    });

    it("Should reject execution if quorum is not reached", async function () {
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("dao-proposal-quorum-fail"));
      await dao.connect(approver1).createProposal("Failed Quorum", dataHash, 3600);

      await dao.connect(approver1).castVote(1, true);

      await ethers.provider.send("evm_increaseTime", [3601]);
      await ethers.provider.send("evm_mine");

      await expect(dao.executeProposal(1)).to.be.revertedWith("DAO: minimum quorum not reached");
    });

    it("Should block sybil members added after proposal snapshot and prevent creator cancellation after votes (SC-03)", async function () {
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("dao-snapshot-test"));
      await dao.connect(approver1).createProposal("Snapshot Guard", dataHash, 3600);

      await dao.addMember(nonApprover.address);

      await expect(
        dao.connect(nonApprover).castVote(1, true)
      ).to.be.revertedWith("DAO: membership postdates proposal snapshot");

      await dao.connect(approver2).castVote(1, false);

      await expect(
        dao.connect(approver1).cancelProposal(1)
      ).to.be.revertedWith("DAO: cannot cancel after voting has started");
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 6. Escrow Two-Party Authorization & Signatures (D-4 / M-20)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Escrow Two-Party Authorization & Signatures", function () {
    let escrowTxId;
    const escrowAmount = ethers.parseEther("1.0");

    beforeEach(async function () {
      await owner.sendTransaction({
        to: await chainBudget.getAddress(),
        value: ethers.parseEther("5.0"),
      });

      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("escrow-service-contract-1"));
      await chainBudget
        .connect(relayer)
        .recordTransaction(dataHash, escrowAmount, supplier.address, false, true);
      escrowTxId = 1;

      await approveAndExecute(escrowTxId);
      const esc = await chainBudget.escrows(escrowTxId);
      expect(esc.isFunded).to.be.true;
      expect(esc.isReleased).to.be.false;
    });

    it("Direct 2-party release: requires both payee (supplier) and payer (approver/owner)", async function () {
      const initialSupplierBalance = await ethers.provider.getBalance(supplier.address);

      // Payer (approver) approves
      await chainBudget.connect(approver1).releaseEscrow(escrowTxId);
      let esc = await chainBudget.escrows(escrowTxId);
      expect(esc.payerApproved).to.be.true;
      expect(esc.payeeApproved).to.be.false;
      expect(esc.isReleased).to.be.false;

      // Payee (supplier) approves
      const tx = await chainBudget.connect(supplier).releaseEscrow(escrowTxId);
      const receipt = await tx.wait();
      const gasUsed = receipt.gasUsed * receipt.gasPrice;

      esc = await chainBudget.escrows(escrowTxId);
      expect(esc.payeeApproved).to.be.true;
      expect(esc.isReleased).to.be.true;

      const finalSupplierBalance = await ethers.provider.getBalance(supplier.address);
      expect(finalSupplierBalance).to.equal(initialSupplierBalance + escrowAmount - gasUsed);
    });

    it("Relayed release with cryptographic payee signature (releaseEscrowWithPayeeSignature)", async function () {
      const initialSupplierBalance = await ethers.provider.getBalance(supplier.address);
      const contractAddress = await chainBudget.getAddress();
      const network = await ethers.provider.getNetwork();
      const chainId = network.chainId;

      await chainBudget.connect(approver1).releaseEscrow(escrowTxId);

      const messageHash = ethers.solidityPackedKeccak256(
        ["address", "uint256", "uint256", "uint256", "address", "string"],
        [contractAddress, chainId, escrowTxId, escrowAmount, supplier.address, "ESCROW_RELEASE"]
      );
      const payeeSig = await supplier.signMessage(ethers.getBytes(messageHash));

      // Relayer submits payee's cryptographic signature
      await chainBudget.connect(relayer).releaseEscrowWithPayeeSignature(escrowTxId, payeeSig);

      const esc = await chainBudget.escrows(escrowTxId);
      expect(esc.payeeApproved).to.be.true;
      expect(esc.isReleased).to.be.true;

      const finalSupplierBalance = await ethers.provider.getBalance(supplier.address);
      expect(finalSupplierBalance).to.equal(initialSupplierBalance + escrowAmount);
    });

    it("Rejects forged or invalid signature on releaseEscrowWithPayeeSignature", async function () {
      const contractAddress = await chainBudget.getAddress();
      const network = await ethers.provider.getNetwork();
      const chainId = network.chainId;

      const messageHash = ethers.solidityPackedKeccak256(
        ["address", "uint256", "uint256", "uint256", "address", "string"],
        [contractAddress, chainId, escrowTxId, escrowAmount, supplier.address, "ESCROW_RELEASE"]
      );
      const forgedSig = await nonApprover.signMessage(ethers.getBytes(messageHash));

      await expect(
        chainBudget.connect(relayer).releaseEscrowWithPayeeSignature(escrowTxId, forgedSig)
      ).to.be.revertedWith("ChainBudget: invalid payee signature");
    });

    it("Prevents single-party unilateral release by owner or relayer without payee consent", async function () {
      // Relayer cannot approve payer side directly
      await expect(
        chainBudget.connect(relayer).releaseEscrow(escrowTxId)
      ).to.be.revertedWith("ChainBudget: not authorized to release this escrow");

      // Owner calls releaseEscrow — only sets payerApproved, does NOT set payeeApproved
      await chainBudget.connect(owner).releaseEscrow(escrowTxId);

      const esc = await chainBudget.escrows(escrowTxId);
      expect(esc.payerApproved).to.be.true;
      expect(esc.payeeApproved).to.be.false;
      expect(esc.isReleased).to.be.false;

      await expect(
        chainBudget.connect(nonApprover).releaseEscrow(escrowTxId)
      ).to.be.revertedWith("ChainBudget: not authorized to release this escrow");
    });

    it("M-20: recordOffchainPayeeConfirmation has been removed; Safe uses resolveEscrowDispute for disputes", async function () {
      expect(chainBudget.interface.getFunction("recordOffchainPayeeConfirmation")).to.equal(null);

      const reasonHash = ethers.keccak256(ethers.toUtf8Bytes("DISPUTE-CASE-001:ipfs://QmProof"));
      await expect(
        chainBudget.connect(relayer).resolveEscrowDispute(escrowTxId, true, reasonHash)
      ).to.be.revertedWithCustomError(chainBudget, "OwnableUnauthorizedAccount");

      await expect(
        chainBudget.connect(owner).resolveEscrowDispute(escrowTxId, true, reasonHash)
      )
        .to.emit(chainBudget, "EscrowDisputeResolved")
        .withArgs(escrowTxId, true, reasonHash, owner.address);

      const esc = await chainBudget.escrows(escrowTxId);
      expect(esc.isReleased).to.be.true;
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 7. Escrow Balance Segregation (SC-2)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Escrow Balance Segregation", function () {
    it("Should track totalLockedEscrow when escrow is funded", async function () {
      const escrowAmount = ethers.parseEther("2.0");
      await owner.sendTransaction({
        to: await chainBudget.getAddress(),
        value: ethers.parseEther("5.0"),
      });

      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("escrow-segregation-test"));
      await chainBudget.connect(relayer).recordTransaction(dataHash, escrowAmount, supplier.address, false, true);
      await approveAndExecute(1);

      expect(await chainBudget.totalLockedEscrow()).to.equal(escrowAmount);
      expect(await chainBudget.getAvailableBalance()).to.equal(ethers.parseEther("3.0"));
    });

    it("Should prevent non-escrow transaction from spending reserved escrow funds", async function () {
      await owner.sendTransaction({
        to: await chainBudget.getAddress(),
        value: ethers.parseEther("3.0"),
      });

      const dataHash1 = ethers.keccak256(ethers.toUtf8Bytes("escrow-lock"));
      await chainBudget
        .connect(relayer)
        .recordTransaction(dataHash1, ethers.parseEther("2.0"), supplier.address, false, true);
      await approveAndExecute(1);

      const dataHash2 = ethers.keccak256(ethers.toUtf8Bytes("regular-spend"));
      await chainBudget
        .connect(relayer)
        .recordTransaction(dataHash2, ethers.parseEther("2.0"), nonApprover.address, false, false);
      await chainBudget.connect(approver1).submitApproval(2);
      await chainBudget.connect(approver2).submitApproval(2);
      await expect(
        chainBudget.connect(relayer).executeTransaction(2)
      ).to.be.revertedWith("ChainBudget: insufficient available balance (escrow funds reserved)");
    });

    it("Should release totalLockedEscrow after escrow is finalized", async function () {
      const escrowAmount = ethers.parseEther("1.0");
      await owner.sendTransaction({
        to: await chainBudget.getAddress(),
        value: ethers.parseEther("5.0"),
      });

      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("escrow-release-lock"));
      await chainBudget.connect(relayer).recordTransaction(dataHash, escrowAmount, supplier.address, false, true);
      await approveAndExecute(1);

      expect(await chainBudget.totalLockedEscrow()).to.equal(escrowAmount);

      await chainBudget.connect(approver1).releaseEscrow(1);
      await chainBudget.connect(supplier).releaseEscrow(1);

      expect(await chainBudget.totalLockedEscrow()).to.equal(0);
    });

    it("Should reject escrow funding that would double-allocate beyond vault balance (SC-01)", async function () {
      await owner.sendTransaction({
        to: await chainBudget.getAddress(),
        value: ethers.parseEther("5.0"),
      });

      const h1 = ethers.keccak256(ethers.toUtf8Bytes("escrow-double-1"));
      await chainBudget
        .connect(relayer)
        .recordTransaction(h1, ethers.parseEther("4.0"), supplier.address, false, true);
      await approveAndExecute(1);

      const h2 = ethers.keccak256(ethers.toUtf8Bytes("escrow-double-2"));
      await chainBudget
        .connect(relayer)
        .recordTransaction(h2, ethers.parseEther("3.0"), supplier.address, false, true);
      await chainBudget.connect(approver1).submitApproval(2);
      await chainBudget.connect(approver2).submitApproval(2);
      await expect(
        chainBudget.connect(relayer).executeTransaction(2)
      ).to.be.revertedWith("ChainBudget: insufficient available balance (escrow funds reserved)");

      expect(await chainBudget.getAvailableBalance()).to.equal(ethers.parseEther("1.0"));
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 8. Approver Removal Threshold Guard (SC-3)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Approver Removal Threshold Guard", function () {
    it("Should prevent removing approver if it would drop below requiredApprovals", async function () {
      await chainBudget.removeApprover(approver3.address);
      const remaining = await chainBudget.getApprovers();
      expect(remaining.length).to.equal(2);

      await expect(
        chainBudget.removeApprover(approver2.address)
      ).to.be.revertedWith("ChainBudget: cannot remove, would drop below required approvals");
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // GAP-12: Zero-address & zero-amount input validation
  // ═══════════════════════════════════════════════════════════════════════════
  describe("Input Validation (GAP-12)", function () {
    it("should reject recordTransaction with zero address recipient", async function () {
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("zero-addr-test"));
      await expect(
        chainBudget.connect(relayer).recordTransaction(dataHash, 1000, ethers.ZeroAddress, false, false)
      ).to.be.revertedWith("ChainBudget: zero address recipient");
    });

    it("should reject recordTransaction with zero amount", async function () {
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes("zero-amount-test"));
      await expect(
        chainBudget.connect(relayer).recordTransaction(dataHash, 0, supplier.address, false, false)
      ).to.be.revertedWith("ChainBudget: amount must be > 0");
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 9. ChainBudgetTreasury Off-Chain Multi-Sig Verification (executeWithSignatures)
  // ═══════════════════════════════════════════════════════════════════════════
  describe("ChainBudgetTreasury Off-Chain Multi-Sig Execution", function () {
    let treasury;
    let domain;
    const types = {
      Approval: [
        { name: "action", type: "string" },
        { name: "txId", type: "string" },
        { name: "amount", type: "string" },
        { name: "description", type: "string" },
        { name: "to", type: "address" },
        { name: "amountWei", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    };

    beforeEach(async function () {
      const TreasuryFactory = await ethers.getContractFactory("ChainBudgetTreasury");
      treasury = await TreasuryFactory.deploy(
        [approver1.address, approver2.address],
        2,
        owner.address
      );
      await treasury.waitForDeployment();

      await owner.sendTransaction({
        to: await treasury.getAddress(),
        value: ethers.parseEther("2.0"),
      });

      const network = await ethers.provider.getNetwork();
      domain = {
        name: "ChainBudget",
        version: "1",
        chainId: network.chainId,
        verifyingContract: await treasury.getAddress(),
      };
    });

    it("Should execute transaction with 2 valid EIP-712 approver signatures and block replay", async function () {
      const txId = "66c000000000000000000999";
      const amountStr = "25000";
      const amountWei = ethers.parseEther("0.5");
      const description = "Equipment purchase";
      const block = await ethers.provider.getBlock("latest");
      const deadline = block.timestamp + 3600;

      const value = {
        action: "APPROVED",
        txId,
        amount: amountStr,
        description,
        to: supplier.address,
        amountWei,
        deadline,
      };

      const sig1 = await approver1.signTypedData(domain, types, value);
      const sig2 = await approver2.signTypedData(domain, types, value);

      await expect(
        treasury.connect(relayer).executeWithSignatures(
          "APPROVED",
          txId,
          amountStr,
          amountWei,
          description,
          supplier.address,
          deadline,
          [sig1, sig2]
        )
      ).to.emit(treasury, "TransactionExecuted");

      expect(await treasury.executedTransactions(txId)).to.be.true;

      await expect(
        treasury.connect(relayer).executeWithSignatures(
          "APPROVED",
          txId,
          amountStr,
          amountWei,
          description,
          supplier.address,
          deadline,
          [sig1, sig2]
        )
      ).to.be.revertedWith("Treasury: Transaction already executed");
    });

    it("Should reject duplicate EIP-712 signatures from the same approver", async function () {
      const txId = "66c000000000000000000998";
      const amountStr = "25000";
      const amountWei = ethers.parseEther("0.5");
      const description = "Equipment purchase";
      const block = await ethers.provider.getBlock("latest");
      const deadline = block.timestamp + 3600;

      const value = {
        action: "APPROVED",
        txId,
        amount: amountStr,
        description,
        to: supplier.address,
        amountWei,
        deadline,
      };

      const sig1 = await approver1.signTypedData(domain, types, value);

      await expect(
        treasury.executeWithSignatures(
          "APPROVED",
          txId,
          amountStr,
          amountWei,
          description,
          supplier.address,
          deadline,
          [sig1, sig1]
        )
      ).to.be.revertedWith("Treasury: Not enough valid unique signatures from approvers");
    });

    it("Should reject expired EIP-712 signatures (SC-05)", async function () {
      const txId = "66c000000000000000000997";
      const amountStr = "25000";
      const amountWei = ethers.parseEther("0.5");
      const description = "Expired transfer";
      const block = await ethers.provider.getBlock("latest");
      const deadline = block.timestamp - 10;

      const value = {
        action: "APPROVED",
        txId,
        amount: amountStr,
        description,
        to: supplier.address,
        amountWei,
        deadline,
      };

      const sig1 = await approver1.signTypedData(domain, types, value);
      const sig2 = await approver2.signTypedData(domain, types, value);

      await expect(
        treasury.executeWithSignatures(
          "APPROVED",
          txId,
          amountStr,
          amountWei,
          description,
          supplier.address,
          deadline,
          [sig1, sig2]
        )
      ).to.be.revertedWith("Treasury: signature expired");
    });

    it("Phase 2 Exit Criterion (H-01/H-02): backend/frontend EIP-712 helper matches eip712Domain(), executes, rejects cross-contract & legacy domainless sigs", async function () {
      const treasuryAddr = await treasury.getAddress();
      const network = await ethers.provider.getNetwork();

      const onChainDomain = await treasury.eip712Domain();
      const helperDomain = buildApprovalDomain({
        chainId: Number(network.chainId),
        verifyingContract: treasuryAddr,
      });
      expect(helperDomain.name).to.equal(onChainDomain.name);
      expect(helperDomain.version).to.equal(onChainDomain.version);
      expect(BigInt(helperDomain.chainId)).to.equal(onChainDomain.chainId);
      expect(helperDomain.verifyingContract).to.equal(onChainDomain.verifyingContract);

      const txId = "66c000000000000000001001";
      const amount = 25000;
      const amountWei = ethers.parseEther("0.25").toString();
      const description = "Phase 2 cross-stack EIP-712 test";
      const block = await ethers.provider.getBlock("latest");
      const deadline = block.timestamp + 3600;

      const typedData = buildApprovalTypedData({
        chainId: Number(network.chainId),
        verifyingContract: treasuryAddr,
        action: "approved",
        txId,
        amount,
        amountWei,
        description,
        to: supplier.address.toLowerCase(),
        deadline,
      });

      expect(typedData.message.to).to.equal(ethers.getAddress(supplier.address));

      const legacyDomain = { name: "ChainBudget", version: "1" };
      const legacySig1 = await approver1.signTypedData(legacyDomain, APPROVAL_TYPES, typedData.message);
      const legacySig2 = await approver2.signTypedData(legacyDomain, APPROVAL_TYPES, typedData.message);
      await expect(
        treasury.executeWithSignatures(
          typedData.message.action,
          typedData.message.txId,
          typedData.message.amount,
          BigInt(typedData.message.amountWei),
          typedData.message.description,
          typedData.message.to,
          typedData.message.deadline,
          [legacySig1, legacySig2]
        )
      ).to.be.revertedWith("Treasury: Not enough valid unique signatures from approvers");

      const ChainBudgetTreasury = await ethers.getContractFactory("ChainBudgetTreasury");
      const otherTreasury = await ChainBudgetTreasury.deploy(
        [approver1.address, approver2.address],
        2,
        owner.address
      );
      await otherTreasury.waitForDeployment();
      const wrongOrgTypedData = buildApprovalTypedData({
        chainId: Number(network.chainId),
        verifyingContract: await otherTreasury.getAddress(),
        action: "approved",
        txId,
        amount,
        amountWei,
        description,
        to: supplier.address,
        deadline,
      });
      const wrongOrgSig1 = await approver1.signTypedData(
        wrongOrgTypedData.domain,
        wrongOrgTypedData.types,
        wrongOrgTypedData.message
      );
      const wrongOrgSig2 = await approver2.signTypedData(
        wrongOrgTypedData.domain,
        wrongOrgTypedData.types,
        wrongOrgTypedData.message
      );
      await expect(
        treasury.executeWithSignatures(
          typedData.message.action,
          typedData.message.txId,
          typedData.message.amount,
          BigInt(typedData.message.amountWei),
          typedData.message.description,
          typedData.message.to,
          typedData.message.deadline,
          [wrongOrgSig1, wrongOrgSig2]
        )
      ).to.be.revertedWith("Treasury: Not enough valid unique signatures from approvers");

      const sig1 = await approver1.signTypedData(typedData.domain, typedData.types, typedData.message);
      const sig2 = await approver2.signTypedData(typedData.domain, typedData.types, typedData.message);
      expect(ethers.verifyTypedData(typedData.domain, typedData.types, typedData.message, sig1)).to.equal(
        approver1.address
      );
      expect(ethers.verifyTypedData(typedData.domain, typedData.types, typedData.message, sig2)).to.equal(
        approver2.address
      );

      const supplierBalBefore = await ethers.provider.getBalance(supplier.address);
      await expect(
        treasury.executeWithSignatures(
          typedData.message.action,
          typedData.message.txId,
          typedData.message.amount,
          BigInt(typedData.message.amountWei),
          typedData.message.description,
          typedData.message.to,
          typedData.message.deadline,
          [sig1, sig2]
        )
      )
        .to.emit(treasury, "TransactionExecuted")
        .withArgs(txId, supplier.address, BigInt(amountWei));

      const supplierBalAfter = await ethers.provider.getBalance(supplier.address);
      expect(supplierBalAfter - supplierBalBefore).to.equal(BigInt(amountWei));

      await expect(
        treasury.executeWithSignatures(
          typedData.message.action,
          typedData.message.txId,
          typedData.message.amount,
          BigInt(typedData.message.amountWei),
          typedData.message.description,
          typedData.message.to,
          typedData.message.deadline,
          [sig1, sig2]
        )
      ).to.be.revertedWith("Treasury: Transaction already executed");
    });
  });
});
