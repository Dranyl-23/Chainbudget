import { expect } from "chai";
import hardhat from "hardhat";
const { ethers } = hardhat;

const SECP256K1_N = BigInt(
  "0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141"
);

function makeMalleableHighS(sigHex) {
  const sig = ethers.Signature.from(sigHex);
  const sBig = BigInt(sig.s);
  const highS = SECP256K1_N - sBig;
  const flippedV = sig.v === 27 ? 28 : 27;
  const highSHex = "0x" + highS.toString(16).padStart(64, "0");
  return ethers.concat([sig.r, highSHex, ethers.toBeHex(flippedV, 1)]);
}

describe("Phase 6: Smart Contract Hardening & Governance Security Suite", function () {
  let safeOwner, relayer, approver1, approver2, approver3, member1, member2, supplier, attacker;
  let vault, treasury, dao, registry, sbt;

  beforeEach(async function () {
    [safeOwner, relayer, approver1, approver2, approver3, member1, member2, supplier, attacker] =
      await ethers.getSigners();

    const ChainBudget = await ethers.getContractFactory("ChainBudget");
    vault = await ChainBudget.deploy(
      [approver1.address, approver2.address, approver3.address],
      2,
      safeOwner.address,
      relayer.address
    );
    await vault.waitForDeployment();

    const Treasury = await ethers.getContractFactory("ChainBudgetTreasury");
    treasury = await Treasury.deploy(
      [approver1.address, approver2.address],
      2,
      safeOwner.address
    );
    await treasury.waitForDeployment();

    const DAO = await ethers.getContractFactory("ChainBudgetDAO");
    dao = await DAO.deploy(2, safeOwner.address, ethers.parseEther("2.0"));
    await dao.waitForDeployment();

    const OrgRegistry = await ethers.getContractFactory("OrgRegistry");
    registry = await OrgRegistry.deploy(safeOwner.address, relayer.address);
    await registry.waitForDeployment();

    const MembershipSBT = await ethers.getContractFactory("MembershipSBT");
    sbt = await MembershipSBT.deploy(safeOwner.address, relayer.address);
    await sbt.waitForDeployment();

    await safeOwner.sendTransaction({
      to: await vault.getAddress(),
      value: ethers.parseEther("10.0"),
    });
    await safeOwner.sendTransaction({
      to: await treasury.getAddress(),
      value: ethers.parseEther("10.0"),
    });
    await safeOwner.sendTransaction({
      to: await dao.getAddress(),
      value: ethers.parseEther("5.0"),
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 1. D-2 / C-05: Multisig Safe ownership vs narrow RELAYER_ROLE
  // ──────────────────────────────────────────────────────────────────────────
  describe("D-2 / C-05: Role Separation (Safe Owner vs Relayer)", function () {
    it("prevents relayer from altering approvers, thresholds, pause, relayer, or unilaterally disbursing funds", async function () {
      await expect(
        vault.connect(relayer).addApprover(attacker.address)
      ).to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount");
      await expect(
        vault.connect(relayer).setRequiredApprovals(1)
      ).to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount");
      await expect(
        vault.connect(relayer).pause()
      ).to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount");
      await expect(
        vault.connect(relayer).setRelayer(attacker.address)
      ).to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount");

      // Relayer CAN record, but transaction starts unapproved and relayer CANNOT approve or execute it
      const h = ethers.keccak256(ethers.toUtf8Bytes("relayer-drain-attempt"));
      await vault.connect(relayer).recordTransaction(h, ethers.parseEther("1.0"), attacker.address, false, false);
      await expect(vault.connect(relayer).submitApproval(1)).to.be.revertedWith(
        "ChainBudget: caller is not an approver"
      );
      await expect(vault.connect(relayer).executeTransaction(1)).to.be.revertedWith(
        "ChainBudget: transaction not approved yet"
      );

      // Safe can clear/rotate relayer cleanly
      await vault.connect(safeOwner).clearRelayer();
      expect(await vault.relayer()).to.equal(ethers.ZeroAddress);
      await expect(
        vault.connect(relayer).recordTransaction(h, 100n, supplier.address, false, false)
      ).to.be.revertedWith("ChainBudget: caller is not relayer or owner");
    });

    it("enforces Safe-only admin controls across OrgRegistry and MembershipSBT while relayer automates day-to-day calls", async function () {
      const orgKey = ethers.keccak256(ethers.toUtf8Bytes("org-safe-test"));
      const dossier = ethers.keccak256(ethers.toUtf8Bytes("dossier-1"));
      await registry.connect(relayer).attestOrganization(orgKey, dossier, 1);
      expect(await registry.isVerified(orgKey)).to.be.true;

      await sbt.connect(relayer).mintMembership(member1.address, "org-safe-test");
      expect(await sbt.isMemberOf(member1.address, "org-safe-test")).to.be.true;

      // Relayer cannot rotate itself or pause OrgRegistry
      await expect(
        registry.connect(relayer).setRelayer(attacker.address)
      ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");
      await expect(
        sbt.connect(relayer).setRelayer(attacker.address)
      ).to.be.revertedWithCustomError(sbt, "OwnableUnauthorizedAccount");
    });

    it("AdminMultisig requires M-of-N signer confirmations before executing privileged owner calls on ChainBudget", async function () {
      const AdminMultisig = await ethers.getContractFactory("AdminMultisig");
      const ms = await AdminMultisig.deploy([approver1.address, approver2.address], 2);
      await ms.waitForDeployment();
      const msAddr = await ms.getAddress();

      const ChainBudget = await ethers.getContractFactory("ChainBudget");
      const msVault = await ChainBudget.deploy(
        [approver1.address, approver2.address, approver3.address],
        2,
        msAddr,
        relayer.address
      );
      await msVault.waitForDeployment();
      expect(await msVault.owner()).to.equal(msAddr);

      // Signer 1 proposes pausing the vault (1 of 2 confirmations)
      const pauseCalldata = msVault.interface.encodeFunctionData("pause");
      await ms.connect(approver1).submitTransaction(await msVault.getAddress(), 0, pauseCalldata);

      // Cannot execute with only 1 confirmation
      await expect(ms.connect(approver1).executeTransaction(1)).to.be.revertedWith(
        "Multisig: insufficient confirmations"
      );

      // Signer 2 confirms -> now 2 of 2 -> execution pauses the vault!
      await ms.connect(approver2).confirmTransaction(1);
      await ms.connect(approver2).executeTransaction(1);
      expect(await msVault.paused()).to.be.true;
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 2. M-16: Approver Removal Clears Pending Votes & Threshold Snapshots
  // ──────────────────────────────────────────────────────────────────────────
  describe("M-16: Approver Removal & Per-Transaction Threshold Snapshot", function () {
    it("clears a removed approver's pending votes and decrements approvalCount", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("m16-remove-vote"));
      await vault.connect(relayer).recordTransaction(h, ethers.parseEther("1.0"), supplier.address, true, false);

      // Approver 1 votes (count = 1 / 2)
      await vault.connect(approver1).submitApproval(1);
      expect((await vault.getTransaction(1)).approvalCount).to.equal(1n);
      expect(await vault.hasApproverApproved(1, approver1.address)).to.be.true;

      // Safe removes approver1 -> pending vote must be revoked and count decremented to 0
      await expect(vault.connect(safeOwner).removeApprover(approver1.address))
        .to.emit(vault, "ApprovalRevoked")
        .withArgs(1n, approver1.address, 0n);

      const txAfter = await vault.getTransaction(1);
      expect(txAfter.approvalCount).to.equal(0n);
      expect(txAfter.isApproved).to.be.false;
      expect(await vault.hasApproverApproved(1, approver1.address)).to.be.false;

      // Approver 2 voting now brings count to 1 (NOT 2), so tx is still unapproved until Approver 3 also votes
      await vault.connect(approver2).submitApproval(1);
      expect((await vault.getTransaction(1)).isApproved).to.be.false;

      await vault.connect(approver3).submitApproval(1);
      expect((await vault.getTransaction(1)).isApproved).to.be.true;
    });

    it("snapshots requiredApprovals per transaction so lowering threshold does not retroactively approve pending txs", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("m16-threshold-snapshot"));
      await vault.connect(relayer).recordTransaction(h, ethers.parseEther("1.0"), supplier.address, true, false);
      expect((await vault.getTransaction(1)).requiredApprovalsSnapshot).to.equal(2n);

      // Lower global threshold to 1
      await vault.connect(safeOwner).setRequiredApprovals(1);

      // Tx #1 STILL requires its snapshotted 2 approvals
      await vault.connect(approver1).submitApproval(1);
      expect((await vault.getTransaction(1)).isApproved).to.be.false;
      await vault.connect(approver2).submitApproval(1);
      expect((await vault.getTransaction(1)).isApproved).to.be.true;

      // New Tx #2 snapshots the new threshold of 1
      const h2 = ethers.keccak256(ethers.toUtf8Bytes("m16-threshold-new"));
      await vault.connect(relayer).recordTransaction(h2, ethers.parseEther("0.5"), supplier.address, true, false);
      expect((await vault.getTransaction(2)).requiredApprovalsSnapshot).to.equal(1n);
      await vault.connect(approver1).submitApproval(2);
      expect((await vault.getTransaction(2)).isApproved).to.be.true;
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 3. D-4 / M-17 / M-18 / M-20: Escrow Timeout Refund, Safe Dispute & Pause Exemptions
  // ──────────────────────────────────────────────────────────────────────────
  describe("D-4 / M-17 / M-18: Escrow Timeout Refund, Safe Dispute & Pause Exemptions", function () {
    const escrowAmt = ethers.parseEther("2.0");

    async function createFundedEscrow(durationSec = 7 * 24 * 3600) {
      const h = ethers.keccak256(ethers.toUtf8Bytes(`escrow-${durationSec}-${Date.now()}`));
      await vault
        .connect(relayer)
        .recordEscrowTransaction(h, escrowAmt, supplier.address, true, durationSec);
      const txId = await vault.txCounter();
      await vault.connect(approver1).submitApproval(txId);
      await vault.connect(approver2).submitApproval(txId);
      await vault.connect(relayer).executeTransaction(txId);
      return txId;
    }

    it("M-17: refunds an expired escrow back to available balance and blocks subsequent release", async function () {
      const txId = await createFundedEscrow(3 * 24 * 3600);
      expect(await vault.totalLockedEscrow()).to.equal(escrowAmt);

      // Before expiry -> revert
      await expect(vault.connect(approver1).refundExpiredEscrow(txId)).to.be.revertedWith(
        "ChainBudget: escrow has not expired"
      );

      // Advance past deadline
      await ethers.provider.send("evm_increaseTime", [3 * 24 * 3600 + 10]);
      await ethers.provider.send("evm_mine");

      // Unauthorized attacker cannot refund
      await expect(vault.connect(attacker).refundExpiredEscrow(txId)).to.be.revertedWith(
        "ChainBudget: not authorized to refund"
      );

      // Approver triggers timeout refund -> locked funds return cleanly to available balance
      await expect(vault.connect(approver1).refundExpiredEscrow(txId))
        .to.emit(vault, "EscrowRefunded")
        .withArgs(txId, escrowAmt, approver1.address);

      expect(await vault.totalLockedEscrow()).to.equal(0n);
      expect(await vault.getAvailableBalance()).to.equal(ethers.parseEther("10.0"));

      // Subsequent release must revert
      await expect(vault.connect(supplier).releaseEscrow(txId)).to.be.revertedWith(
        "ChainBudget: escrow already refunded"
      );
    });

    it("D-4: Multisig Safe can resolve a dispute either by refunding to vault or releasing to payee with reasonHash", async function () {
      const txId = await createFundedEscrow(30 * 24 * 3600);
      const reasonHash = ethers.keccak256(ethers.toUtf8Bytes("SUPPLIER-NON-DELIVERY-REPORT-42"));

      // Rejects zero reasonHash and non-Safe callers
      await expect(
        vault.connect(safeOwner).resolveEscrowDispute(txId, false, ethers.ZeroHash)
      ).to.be.revertedWith("ChainBudget: reason hash required");
      await expect(
        vault.connect(approver1).resolveEscrowDispute(txId, false, reasonHash)
      ).to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount");

      await expect(vault.connect(safeOwner).resolveEscrowDispute(txId, false, reasonHash))
        .to.emit(vault, "EscrowDisputeResolved")
        .withArgs(txId, false, reasonHash, safeOwner.address)
        .and.to.emit(vault, "EscrowRefunded");

      expect(await vault.totalLockedEscrow()).to.equal(0n);
    });

    it("M-18: emergency pause stops new deposits/outflows while keeping already-funded escrow release & refund callable", async function () {
      const txId = await createFundedEscrow(2 * 24 * 3600);
      const txId2 = await createFundedEscrow(2 * 24 * 3600);

      await vault.connect(safeOwner).pause();

      // New deposits and new tx recordings are blocked while paused
      await expect(
        safeOwner.sendTransaction({ to: await vault.getAddress(), value: 1000n })
      ).to.be.revertedWithCustomError(vault, "EnforcedPause");

      // Already-funded escrow release STILL works while paused
      const balBefore = await ethers.provider.getBalance(supplier.address);
      await vault.connect(approver1).releaseEscrow(txId);
      const releaseTx = await vault.connect(supplier).releaseEscrow(txId);
      const rcpt = await releaseTx.wait();
      const balAfter = await ethers.provider.getBalance(supplier.address);
      expect(balAfter - balBefore + rcpt.gasUsed * rcpt.gasPrice).to.equal(escrowAmt);

      // Expired escrow refund ALSO works while paused
      await ethers.provider.send("evm_increaseTime", [2 * 24 * 3600 + 10]);
      await ethers.provider.send("evm_mine");
      await expect(vault.connect(approver1).refundExpiredEscrow(txId2)).to.emit(
        vault,
        "EscrowRefunded"
      );
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 4. D-3 / M-19: DAO Quorum Snapshot, No Owner Vote Bypass & Constrained Executor
  // ──────────────────────────────────────────────────────────────────────────
  describe("D-3 / M-19: DAO Strict Governance & Constrained On-Chain Executor", function () {
    let mockTarget;

    beforeEach(async function () {
      const MockDaoTarget = await ethers.getContractFactory("MockDaoTarget");
      mockTarget = await MockDaoTarget.deploy();
      await mockTarget.waitForDeployment();

      await dao.connect(safeOwner).addMember(member1.address);
      await dao.connect(safeOwner).addMember(member2.address);
    });

    it("M-19: removes owner vote bypass and locks quorumSnapshot per proposal", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("dao-m19"));
      // Owner is NOT a member -> cannot propose or vote!
      await expect(
        dao.connect(safeOwner).createProposal("Owner Bypass", h, 3600)
      ).to.be.revertedWith("DAO: only members can vote or propose");

      await dao.connect(member1).createProposal("Locked Quorum Test", h, 3600);
      await expect(
        dao.connect(safeOwner).castVote(1, true)
      ).to.be.revertedWith("DAO: only members can vote or propose");

      // Only 1 vote cast while quorumSnapshot == 2
      await dao.connect(member1).castVote(1, true);

      // Safe lowers global minQuorum to 1 retroactively -> proposal #1 MUST still enforce quorumSnapshot = 2!
      await dao.connect(safeOwner).setMinQuorum(1);

      await ethers.provider.send("evm_increaseTime", [3601 + 24 * 3600]);
      await ethers.provider.send("evm_mine");

      await expect(dao.executeProposal(1)).to.be.revertedWith("DAO: minimum quorum not reached");
    });

    it("D-3: executes allow-listed target call with capped value after 24h delay, and lets Safe veto during delay", async function () {
      const targetAddr = await mockTarget.getAddress();
      const h = ethers.keccak256(ethers.toUtf8Bytes("dao-exec-1"));
      const calldata = mockTarget.interface.encodeFunctionData("recordDisbursement", [
        "Solar Panels Grant",
      ]);

      // Reject non-allowlisted target
      await expect(
        dao
          .connect(member1)
          .createExecutableProposal("Unauthorized Target", h, 3600, targetAddr, ethers.parseEther("1.0"), calldata)
      ).to.be.revertedWith("DAO: target not allow-listed");

      // Safe allow-lists target
      await dao.connect(safeOwner).setAllowedTarget(targetAddr, true);

      // Reject value above maxExecutionValue (2 ETH)
      await expect(
        dao
          .connect(member1)
          .createExecutableProposal("Over Cap", h, 3600, targetAddr, ethers.parseEther("3.0"), calldata)
      ).to.be.revertedWith("DAO: value exceeds maxExecutionValue");

      // Valid executable proposal (1.5 ETH <= 2 ETH cap)
      await dao
        .connect(member1)
        .createExecutableProposal("Solar Grant", h, 3600, targetAddr, ethers.parseEther("1.5"), calldata);

      await dao.connect(member1).castVote(1, true);
      await dao.connect(member2).castVote(1, true);

      // Voting ends, 24h delay active
      await ethers.provider.send("evm_increaseTime", [3601]);
      await ethers.provider.send("evm_mine");
      await expect(dao.executeProposal(1)).to.be.revertedWith("DAO: execution delay active");

      // After 24h delay -> executes target call with 1.5 ETH
      await ethers.provider.send("evm_increaseTime", [24 * 3600]);
      await ethers.provider.send("evm_mine");

      await expect(dao.executeProposal(1))
        .to.emit(dao, "ProposalActionExecuted")
        .and.to.emit(mockTarget, "TargetDisbursementRecorded");

      expect(await mockTarget.lastAmount()).to.equal(ethers.parseEther("1.5"));
      expect(await mockTarget.lastMemo()).to.equal("Solar Panels Grant");
      expect(await mockTarget.callCount()).to.equal(1n);

      // Second proposal: Safe vetoes during 24h execution delay
      await dao
        .connect(member1)
        .createExecutableProposal("Malicious Grant", h, 3600, targetAddr, ethers.parseEther("1.0"), calldata);
      await dao.connect(member1).castVote(2, true);
      await dao.connect(member2).castVote(2, true);

      await ethers.provider.send("evm_increaseTime", [3601]);
      await ethers.provider.send("evm_mine");

      // Safe cancels during the 24h delay
      await expect(dao.connect(safeOwner).cancelProposal(2))
        .to.emit(dao, "ProposalCancelled")
        .withArgs(2n, safeOwner.address);

      await ethers.provider.send("evm_increaseTime", [24 * 3600]);
      await ethers.provider.send("evm_mine");

      await expect(dao.executeProposal(2)).to.be.revertedWith("DAO: proposal was cancelled");
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 5. Reentrancy & ECDSA Signature Malleability Tests (§2 Test Coverage)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Reentrancy & Signature Malleability Protection", function () {
    it("blocks reentrancy attempts on ChainBudget.executeTransaction, releaseEscrow, and ChainBudgetDAO.executeProposal", async function () {
      const Attacker = await ethers.getContractFactory("ReentrancyAttacker");
      const reentrant = await Attacker.deploy();
      await reentrant.waitForDeployment();
      const attackerAddr = await reentrant.getAddress();

      // 1. Reentrancy on ChainBudget.executeTransaction
      const h1 = ethers.keccak256(ethers.toUtf8Bytes("reenter-exec"));
      await vault.connect(relayer).recordTransaction(h1, ethers.parseEther("1.0"), attackerAddr, true, false);
      await vault.connect(approver1).submitApproval(1);
      await vault.connect(approver2).submitApproval(1);
      await reentrant.configure(1, await vault.getAddress(), 1); // Mode.ChainBudgetExecute

      await vault.connect(relayer).executeTransaction(1);
      expect(await reentrant.attackAttempts()).to.equal(1n);
      expect(await reentrant.reentrancySucceeded()).to.be.false;
      expect(await ethers.provider.getBalance(attackerAddr)).to.equal(ethers.parseEther("1.0"));

      // 2. Reentrancy on ChainBudget.releaseEscrow
      const h2 = ethers.keccak256(ethers.toUtf8Bytes("reenter-escrow"));
      await vault.connect(relayer).recordTransaction(h2, ethers.parseEther("1.0"), attackerAddr, true, true);
      await vault.connect(approver1).submitApproval(2);
      await vault.connect(approver2).submitApproval(2);
      await vault.connect(relayer).executeTransaction(2);
      await reentrant.configure(2, await vault.getAddress(), 2); // Mode.ChainBudgetReleaseEscrow

      const reasonHash = ethers.keccak256(ethers.toUtf8Bytes("dispute-reenter-test"));
      await vault.connect(safeOwner).resolveEscrowDispute(2, true, reasonHash);
      expect(await reentrant.attackAttempts()).to.equal(1n);
      expect(await reentrant.reentrancySucceeded()).to.be.false;
      expect(await ethers.provider.getBalance(attackerAddr)).to.equal(ethers.parseEther("2.0"));

      // 3. Reentrancy on ChainBudgetDAO.executeProposal
      await dao.connect(safeOwner).addMember(member1.address);
      await dao.connect(safeOwner).addMember(member2.address);
      await dao.connect(safeOwner).setAllowedTarget(attackerAddr, true);
      const callData = reentrant.interface.encodeFunctionData("executeAction");
      await dao
        .connect(member1)
        .createExecutableProposal("Reenter DAO", h1, 3600, attackerAddr, ethers.parseEther("1.0"), callData);
      await dao.connect(member1).castVote(1, true);
      await dao.connect(member2).castVote(1, true);
      await reentrant.configure(3, await dao.getAddress(), 1); // Mode.DaoExecute

      await ethers.provider.send("evm_increaseTime", [3601 + 24 * 3600]);
      await ethers.provider.send("evm_mine");

      await dao.executeProposal(1);
      expect(await reentrant.attackAttempts()).to.equal(1n);
      expect(await reentrant.reentrancySucceeded()).to.be.false;
      expect(await ethers.provider.getBalance(attackerAddr)).to.equal(ethers.parseEther("3.0"));
    });

    it("rejects malleable high-s ECDSA signatures on both ChainBudget escrow and ChainBudgetTreasury", async function () {
      const network = await ethers.provider.getNetwork();

      // 1. ChainBudget.releaseEscrowWithPayeeSignature malleability check
      const escrowAmt = ethers.parseEther("1.0");
      const h = ethers.keccak256(ethers.toUtf8Bytes("malleability-escrow"));
      await vault.connect(relayer).recordTransaction(h, escrowAmt, supplier.address, true, true);
      await vault.connect(approver1).submitApproval(1);
      await vault.connect(approver2).submitApproval(1);
      await vault.connect(relayer).executeTransaction(1);
      await vault.connect(approver1).releaseEscrow(1);

      const messageHash = ethers.solidityPackedKeccak256(
        ["address", "uint256", "uint256", "uint256", "address", "string"],
        [await vault.getAddress(), network.chainId, 1, escrowAmt, supplier.address, "ESCROW_RELEASE"]
      );
      const validSig = await supplier.signMessage(ethers.getBytes(messageHash));
      const malleableSig = makeMalleableHighS(validSig);

      await expect(
        vault.connect(relayer).releaseEscrowWithPayeeSignature(1, malleableSig)
      ).to.be.revertedWithCustomError(vault, "ECDSAInvalidSignatureS");

      // 2. ChainBudgetTreasury.executeWithSignatures malleability check
      const domain = {
        name: "ChainBudget",
        version: "1",
        chainId: network.chainId,
        verifyingContract: await treasury.getAddress(),
      };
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
      const latest = await ethers.provider.getBlock("latest");
      const deadline = latest.timestamp + 3600;
      const val = {
        action: "APPROVED",
        txId: "tx-malleable-1",
        amount: "1000",
        description: "Malleability test",
        to: supplier.address,
        amountWei: ethers.parseEther("0.5"),
        deadline,
      };
      const sig1 = await approver1.signTypedData(domain, types, val);
      const sig2 = await approver2.signTypedData(domain, types, val);
      const malleableSig2 = makeMalleableHighS(sig2);

      await expect(
        treasury.executeWithSignatures(
          val.action,
          val.txId,
          val.amount,
          val.amountWei,
          val.description,
          val.to,
          val.deadline,
          [sig1, malleableSig2]
        )
      ).to.be.revertedWithCustomError(treasury, "ECDSAInvalidSignatureS");
    });

    it("C-01: rejects ChainBudgetTreasury.executeWithSignatures when action is 'rejected'", async function () {
      const network = await ethers.provider.getNetwork();
      const domain = {
        name: "ChainBudget",
        version: "1",
        chainId: network.chainId,
        verifyingContract: await treasury.getAddress(),
      };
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
      const latestBlock = await ethers.provider.getBlock("latest");
      const val = {
        action: "rejected",
        txId: "tx-rejected-drain-attempt",
        amount: "5000",
        description: "Malicious claim rejected by officers",
        to: supplier.address,
        amountWei: ethers.parseEther("0.5"),
        deadline: latestBlock.timestamp + 3600,
      };
      const sig1 = await approver1.signTypedData(domain, types, val);
      const sig2 = await approver2.signTypedData(domain, types, val);

      await expect(
        treasury.executeWithSignatures(
          val.action,
          val.txId,
          val.amount,
          val.amountWei,
          val.description,
          val.to,
          val.deadline,
          [sig1, sig2]
        )
      ).to.be.revertedWith("Treasury: action must be approved");
    });

    it("C-02: allows owner to cancel pending transactions to free MAX_PENDING_TXS slots", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("cancel-pending-test"));
      await vault.connect(relayer).recordTransaction(h, ethers.parseEther("0.2"), supplier.address, true, false);
      expect((await vault.getPendingTransactionIds()).length).to.equal(1);

      await vault.connect(safeOwner).cancelPendingTransaction(1);
      expect((await vault.getPendingTransactionIds()).length).to.equal(0);
      expect(await vault.cancelledTransactions(1)).to.equal(true);

      await expect(vault.connect(approver1).submitApproval(1)).to.be.revertedWith("ChainBudget: transaction cancelled");
    });

    it("P2-2: MembershipSBT rejects XML/SVG-injecting orgId strings", async function () {
      await expect(
        sbt.connect(relayer).mintMembership(supplier.address, "<script>alert(1)</script>")
      ).to.be.revertedWith("MembershipSBT: invalid orgId character");
    });
  });
});
