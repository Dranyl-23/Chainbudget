import React, { useEffect, useState, useRef } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, Alert, RefreshControl, FlatList, Animated, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useOrg } from '../context/OrgContext';
import { useToast } from '../context/ToastContext';
import { useSocket } from '../context/SocketContext';
import { useTheme } from '../context/ThemeContext';
import { ethers } from 'ethers';
import { signApprovalAction } from '../lib/wallet';
import {
  normalizeChecksumAddress,
  resolveApprovalAmountWei,
  resolveVerifyingContract,
} from '../lib/eip712';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { triggerSuccessHaptic, triggerErrorHaptic, triggerLightHaptic, authenticateWithBiometrics } from '../lib/biometrics';
import { useAppLock } from '../context/AppLockContext';
import PinPromptModal from '../components/PinPromptModal';
import { SkeletonTransactionList } from '../components/SkeletonLoader';
import ApprovalConfirmModal from '../components/ApprovalConfirmModal';
import SwipeableApprovalCard from '../components/SwipeableApprovalCard';
import ScaleButton from '../components/ScaleButton';
import SuccessCelebrationModal from '../components/SuccessCelebrationModal';
import OrgBottomSheet from '../components/OrgBottomSheet';
import { getCachedApprovals, setCachedApprovals } from '../lib/cache';

export default function ApprovalsScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { organizations, activeOrgId, setActiveOrgId } = useOrg();
  const { showToast } = useToast();
  const { on } = useSocket();
  const { colors, isDark } = useTheme();
  const { hasPinSet } = useAppLock();
  const navigation = useNavigation<any>();
  const pinResolverRef = useRef<((ok: boolean) => void) | null>(null);
  const [pinModalVisible, setPinModalVisible] = useState(false);

  const [pendingTx, setPendingTx] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [signingTxId, setSigningTxId] = useState<string | null>(null);

  // Filter & Search State
  const [filterTab, setFilterTab] = useState<'needs_my_sign' | 'awaiting_others' | 'urgent' | 'all'>('needs_my_sign');
  const [searchQuery, setSearchQuery] = useState('');

  // Org Selector Bottom Sheet State
  const [showOrgSheet, setShowOrgSheet] = useState(false);

  // Modal State
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  const [targetTx, setTargetTx] = useState<any>(null);
  const [targetAction, setTargetAction] = useState<'approved' | 'rejected' | null>(null);

  // Celebration state
  const [celebration, setCelebration] = useState<{ visible: boolean; title: string; subtitle?: string }>({
    visible: false,
    title: '',
  });

  const fadeAnim = useRef(new Animated.Value(0)).current;
  // Prefetched budget/summary snapshot so tapping Approve opens the confirm modal instantly (0ms)
  const budgetSnapshotRef = useRef<{
    orgId: string;
    budgets: any[];
    totalIncome: number;
    totalExpenses: number;
    fetchedAt: number;
  } | null>(null);

  useEffect(() => {
    let isMounted = true;
    if (activeOrgId) {
      // Instant cache snapshot
      getCachedApprovals(activeOrgId).then((cached) => {
        if (isMounted && cached && cached.length > 0) {
          setPendingTx(cached);
          fadeAnim.setValue(1);
        }
      });
      fetchPending(activeOrgId);
    }
    return () => {
      isMounted = false;
    };
  }, [activeOrgId]);

  // Live WebSocket Subscription: Auto-update approvals list on real-time transaction updates
  useEffect(() => {
    if (!activeOrgId) return;

    const unsub = on('transaction_updated', (data: any) => {
      if (!data?.orgId || data.orgId === activeOrgId) {
        fetchPending(activeOrgId);
        triggerLightHaptic();
      }
    });

    return () => unsub();
  }, [activeOrgId, on]);

  const prefetchBudgetSnapshot = async (orgId: string) => {
    try {
      const [budgetsRes, summaryRes] = await Promise.all([
        api.get(`/budget?orgId=${orgId}`),
        api.get(`/reports/summary?orgId=${orgId}`),
      ]);
      const budgets: any[] = budgetsRes.data?.budgets || budgetsRes.data || [];
      const totalIncome: number = summaryRes.data?.totalIncome ?? 0;
      const totalExpenses: number = summaryRes.data?.totalExpenses ?? 0;
      budgetSnapshotRef.current = {
        orgId,
        budgets,
        totalIncome,
        totalExpenses,
        fetchedAt: Date.now(),
      };
      return budgetSnapshotRef.current;
    } catch {
      return null;
    }
  };

  const fetchPending = async (orgId: string) => {
    if (pendingTx.length === 0) setLoading(true);
    // Warm budget overspend snapshot in parallel (non-blocking)
    prefetchBudgetSnapshot(orgId).catch(() => {});
    try {
      const [pendingRes, requestedRes] = await Promise.all([
        api.get(`/transactions?orgId=${orgId}&status=pending_approval&limit=100`),
        api.get(`/transactions?orgId=${orgId}&status=requested&limit=100`).catch(() => ({ data: { transactions: [] } })),
      ]);
      const pendingList =
        pendingRes.data.transactions ||
        pendingRes.data.data ||
        (Array.isArray(pendingRes.data) ? pendingRes.data : []);
      const requestedList =
        requestedRes.data.transactions ||
        requestedRes.data.data ||
        (Array.isArray(requestedRes.data) ? requestedRes.data : []);
      const txMap = new Map<string, any>();
      pendingList.forEach((t: any) => txMap.set(t._id, t));
      requestedList.forEach((t: any) => txMap.set(t._id, t));
      const list = Array.from(txMap.values());
      setPendingTx(list);
      setCachedApprovals(orgId, list);
      Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
    } catch (err) {
      console.error(err);
      showToast('Failed to load approvals. Pull down to refresh.', 'error');
    } finally {
      setLoading(false);
    }
  };


  const onRefresh = () => {
    setRefreshing(true);
    if (activeOrgId) {
      fetchPending(activeOrgId).finally(() => setRefreshing(false));
    } else {
      setRefreshing(false);
    }
  };

  // Check if user is Admin (Level 1 or 2) in the active org
  const activeMembership = user?.memberships?.find((m: any) =>
    (m.organization?._id || m.organization) === activeOrgId
  );
  const roleLevel = activeMembership?.roleLevel || 4;
  const isAdmin = roleLevel <= 2 || Boolean((user as any)?.isSuperAdmin);

  const currentUserId = user?.id || (user as any)?._id;
  const userWallet = user?.walletAddress?.toLowerCase();

  const isSubmittedByMe = (tx: any) => {
    const submitterId =
      tx?.submittedBy?._id ||
      tx?.submittedBy?.id ||
      (typeof tx?.submittedBy === 'string' && !tx.submittedBy.startsWith('0x') ? tx.submittedBy : null);
    const submitterWallet =
      tx?.submittedBy?.walletAddress?.toLowerCase() ||
      (typeof tx?.submittedBy === 'string' && tx.submittedBy.startsWith('0x') ? tx.submittedBy.toLowerCase() : null);

    return Boolean(
      (currentUserId && submitterId && submitterId.toString() === currentUserId.toString()) ||
      (userWallet && submitterWallet && submitterWallet === userWallet)
    );
  };

  const isApprovalExpired = (tx: any) =>
    tx?.status !== 'requested' &&
    typeof tx?.approvalDeadline === 'number' &&
    Number.isSafeInteger(tx.approvalDeadline) &&
    tx.approvalDeadline > 0 &&
    Math.floor(Date.now() / 1000) > tx.approvalDeadline;

  const formatDeadlineDate = (deadline?: number) =>
    deadline
      ? new Date(deadline * 1000).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : '';

  const promptConfirmation = async (tx: any, action: 'approved' | 'rejected') => {
    if (action === 'approved' && isApprovalExpired(tx)) {
      await triggerErrorHaptic();
      showToast('Approval window has expired. Dismiss this item and submit a new request if still needed.', 'warning');
      return;
    }
    // Maker-Checker guard: submitter may never approve their own transaction (prevents HTTP 403)
    if (action === 'approved' && isSubmittedByMe(tx)) {
      await triggerErrorHaptic();
      showToast('You cannot approve a transaction you submitted. Another officer must sign it.', 'warning');
      return;
    }
    // Budget Overspend Check: Warn before approving expenses that exceed budget
    // Uses prefetched snapshot (<60s old) for instant modal response, falling back to live fetch if stale.
    if (action === 'approved' && tx.type === 'expense' && activeOrgId) {
      try {
        const cachedSnap = budgetSnapshotRef.current;
        const isFresh =
          cachedSnap &&
          cachedSnap.orgId === activeOrgId &&
          Date.now() - cachedSnap.fetchedAt < 60 * 1000;
        const snap = isFresh ? cachedSnap : await prefetchBudgetSnapshot(activeOrgId);
        if (!snap) throw new Error('No budget snapshot');
        const { budgets, totalIncome, totalExpenses } = snap;
        const remainingBudget = totalIncome - totalExpenses;

        // Check category-specific budget if one matches
        const targetCategory = (tx.budgetCategory || tx.category || '').toLowerCase();
        const matchedBudget = budgets.find(
          (b: any) => b.name?.toLowerCase() === targetCategory
        );
        const categoryRemaining = matchedBudget
          ? matchedBudget.allocated - matchedBudget.spent
          : null;

        const overspendsCategoryBudget = categoryRemaining !== null && tx.amount > categoryRemaining;
        const overspendsTotal = remainingBudget < tx.amount;

        if (overspendsCategoryBudget || overspendsTotal) {
          const warningMsg = overspendsCategoryBudget
            ? `This ₱${tx.amount.toLocaleString()} expense exceeds the "${matchedBudget.name}" category budget (only ₱${categoryRemaining.toLocaleString()} remaining).`
            : `This ₱${tx.amount.toLocaleString()} expense exceeds the remaining org budget (₱${remainingBudget.toLocaleString()} available).`;

          await new Promise<void>((resolve) => {
            Alert.alert(
              '⚠️ Budget Overspend Warning',
              `${warningMsg}\n\nDo you still want to approve this transaction?`,
              [
                { text: 'Cancel', style: 'cancel', onPress: () => resolve() },
                {
                  text: 'Approve Anyway',
                  style: 'destructive',
                  onPress: () => {
                    setTargetTx(tx);
                    setTargetAction(action);
                    setConfirmModalVisible(true);
                    triggerLightHaptic();
                    resolve();
                  },
                },
              ]
            );
          });
          return;
        }
      } catch {
        // Budget check failed silently — still allow approval
      }
    }

    setTargetTx(tx);
    setTargetAction(action);
    setConfirmModalVisible(true);
    triggerLightHaptic();
  };

  const requestAppPinFallback = () =>
    new Promise<boolean>((resolve) => {
      if (!hasPinSet) {
        resolve(false);
        return;
      }
      pinResolverRef.current = resolve;
      setPinModalVisible(true);
    });

  const handleExecuteSign = async (comment: string) => {
    if (!targetTx || !targetAction) return;

    const tx = targetTx;
    const action = targetAction;
    const expiredDismissal = action === 'rejected' && isApprovalExpired(tx);

    // 🔐 H-20 / D-6: Require biometrics (or device passcode / App PIN fallback) for EVERY signature
    const authResult = await authenticateWithBiometrics(
      action === 'approved'
        ? `Authorize Multi-Sig Payout of ₱${(tx.amount || 0).toLocaleString()}`
        : expiredDismissal
          ? `Dismiss Expired Request of ₱${(tx.amount || 0).toLocaleString()}`
          : `Authorize Rejection of ₱${(tx.amount || 0).toLocaleString()}`,
      hasPinSet ? { pinFallback: requestAppPinFallback } : undefined
    );
    if (!authResult.success) {
      showToast(authResult.error || 'Authorization cancelled or failed.', 'error');
      await triggerErrorHaptic();
      return;
    }

    const previousTxList = [...pendingTx];
    const userId = (user as any)?._id || (user as any)?.id;
    const userWallet = user?.walletAddress?.toLowerCase();

    // ── 1. Optimistic Instant UI Update (0ms Response Rate) ──────────────────
    setConfirmModalVisible(false);
    setPendingTx((prev) =>
      prev.map((t) => {
        if (t._id !== tx._id) return t;

        const existingApprovedBy = t.approvedBy || [];
        const newApprovedBy = action === 'approved'
          ? [...existingApprovedBy, { _id: userId, walletAddress: user?.walletAddress, displayName: user?.displayName }]
          : existingApprovedBy;

        const existingApprovals = t.approvals || [];
        const newApprovals = [
          ...existingApprovals,
          {
            approver: { _id: userId, displayName: user?.displayName, walletAddress: user?.walletAddress },
            action,
            createdAt: new Date().toISOString(),
          },
        ];

        return {
          ...t,
          hasVoted: true,
          approvalCount: action === 'approved' ? (t.approvalCount || 0) + 1 : (t.approvalCount || 0),
          approvedBy: newApprovedBy,
          approvals: newApprovals,
          status: action === 'rejected' ? 'rejected' : t.status,
        };
      })
    );

    // ── Member Request (Level 3) Direct Officer Review ────────────────────────
    if (tx.status === 'requested') {
      try {
        setSigningTxId(tx._id);
        await api.patch(
          `/transactions/${tx._id}/process-request`,
          {
            action: action === 'approved' ? 'approve' : 'reject',
            organizationId: activeOrgId,
          },
          {
            params: { orgId: activeOrgId },
          }
        );
        setCelebration({
          visible: true,
          title: action === 'approved' ? 'Request Approved! 🎉' : 'Request Rejected',
          subtitle: `Member fund request of ₱${(tx.amount || 0).toLocaleString()} has been processed`,
        });
        await triggerSuccessHaptic();
        showToast(
          action === 'approved'
            ? 'Member request approved & synced!'
            : 'Member request rejected.',
          'success'
        );
        if (activeOrgId) fetchPending(activeOrgId);
      } catch (err: any) {
        const serverError = err?.response?.data?.error || err?.message || 'Failed to process request. Reverted.';
        console.warn('Process request error:', err?.response?.status, serverError);
        setPendingTx(previousTxList);
        setCelebration({ visible: false, title: '', subtitle: '' });
        await triggerErrorHaptic();
        showToast(serverError, 'error');
      } finally {
        setSigningTxId(null);
      }
      return;
    }

    // ── 2. Background Cryptographic Signing & Network Sync ───────────────────
    try {
      setSigningTxId(tx._id);

      let candidateTo = tx.to || tx.submittedBy?.walletAddress || '';
      if (!candidateTo && typeof tx.submittedBy === 'string' && tx.submittedBy.startsWith('0x')) {
        candidateTo = tx.submittedBy;
      }
      // H-20: Strictly require valid non-zero checksummed recipient and real wei units
      if (candidateTo && ethers.isAddress(candidateTo) && ethers.getAddress(candidateTo) === ethers.ZeroAddress) {
        throw new Error('Recipient wallet address cannot be the zero address.');
      }
      const toAddress = normalizeChecksumAddress(candidateTo, 'recipient wallet');
      if (typeof tx.approvalDeadline !== 'number' || !Number.isSafeInteger(tx.approvalDeadline) || tx.approvalDeadline <= 0) {
        throw new Error('Transaction is missing a valid approval deadline and cannot be signed.');
      }
      const activeOrg = organizations.find((o) => o._id === activeOrgId);
      const verifyingContract = resolveVerifyingContract(
        tx.organization?.contractAddress || (activeOrg as any)?.contractAddress
      );
      const amountStr = String(tx.amount);
      const amountWei = resolveApprovalAmountWei(tx.amount, tx.amountWei);

      const signature = await signApprovalAction(
        tx._id.toString(),
        action,
        amountStr,
        tx.description || '',
        toAddress,
        amountWei,
        tx.approvalDeadline,
        verifyingContract
      );

      const idempotencyKey = `cb-mobile-approval-${tx._id}-${userId || 'anon'}-${action}`;
      await api.post(
        `/approvals/${tx._id}`,
        {
          action,
          signature,
          organizationId: activeOrgId,
          comment:
            comment ||
            (expiredDismissal
              ? 'Dismissed expired transaction via mobile'
              : `${action === 'approved' ? 'Approved' : 'Rejected'} via mobile`),
          to: toAddress,
          amountWei,
        },
        {
          headers: { 'X-Idempotency-Key': idempotencyKey },
        }
      );

      setCelebration({
        visible: true,
        title:
          action === 'approved'
            ? 'Approval Signed! 🎉'
            : expiredDismissal
              ? 'Expired Request Dismissed'
              : 'Request Rejected',
        subtitle: expiredDismissal
          ? `Cleared expired request of ₱${(tx.amount || 0).toLocaleString()} from your pending queue`
          : `Cryptographic EIP-712 signature anchored for ₱${(tx.amount || 0).toLocaleString()}`,
      });
      await triggerSuccessHaptic();

      if (activeOrgId) fetchPending(activeOrgId);
    } catch (err: any) {
      const serverError = err?.response?.data?.error || err?.message || 'Failed to submit approval. Reverted.';
      console.warn('Sign / Approve Error (Rolling back optimistic state):', err?.response?.status, serverError);
      // Rollback to previous state if network or signing fails
      setPendingTx(previousTxList);
      setCelebration({ visible: false, title: '', subtitle: '' });
      await triggerErrorHaptic();
      showToast(serverError, 'error');
    } finally {
      setSigningTxId(null);
    }
  };

  const renderTransactionCard = ({ item: tx }: { item: any }) => {
    const activeOrg = organizations.find((o) => o._id === activeOrgId);
    const requiredApprovals = activeOrg?.requiredApprovals || tx.organization?.requiredApprovals || 2;
    const currentApprovals = tx.approvalCount || tx.approvals?.filter((a: any) => a.action === 'approved').length || (tx.approvedBy ? tx.approvedBy.length : 0);
    const pct = Math.min(Math.round((currentApprovals / requiredApprovals) * 100), 100);

    const userId = (user as any)?._id || (user as any)?.id;
    const userWallet = user?.walletAddress?.toLowerCase();

    const userApprovedInApprovedBy = tx.approvedBy?.find(
      (a: any) => (a._id && a._id.toString() === userId?.toString()) || (a.walletAddress && a.walletAddress.toLowerCase() === userWallet)
    );

    const userVoteInApprovals = tx.approvals?.find(
      (a: any) => (a.approver?._id || a.approver) === userId || (a.walletAddress && a.walletAddress.toLowerCase() === userWallet)
    );

    const hasVoted = Boolean(tx.hasVoted) || Boolean(userApprovedInApprovedBy) || Boolean(userVoteInApprovals);
    const voteAction = userVoteInApprovals?.action || (userApprovedInApprovedBy ? 'approved' : tx.hasVoted ? 'approved' : null);
    const submittedByCurrentUser = isSubmittedByMe(tx);
    const expired = isApprovalExpired(tx);
    const deadlineLabel = formatDeadlineDate(tx.approvalDeadline);

    return (
      <SwipeableApprovalCard
        onSwipeApprove={() => promptConfirmation(tx, 'approved')}
        onSwipeReject={() => promptConfirmation(tx, 'rejected')}
        disabled={expired || hasVoted || submittedByCurrentUser || signingTxId === tx._id}
      >
        <View
          style={{
            backgroundColor: colors.card,
            borderRadius: 22,
            padding: 16,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          {/* Top Row: Description & Amount — Tap to view details */}
          <TouchableOpacity
            onPress={() => navigation.navigate('TransactionDetail', { txId: tx._id })}
            activeOpacity={0.7}
            className="flex-row justify-between items-start mb-2"
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Transaction: ${tx.description}, Amount: ${tx.amount} PHP`}
          >
            <View className="flex-1 mr-2">
              <Text style={{ color: colors.textPrimary }} className="font-extrabold text-base mb-1">{tx.description}</Text>
              <Text style={{ color: colors.textMuted }} className="text-xs">
                Requested by: {tx.submittedBy?.displayName || 'Unknown'}
              </Text>
            </View>
            <Text style={{ color: colors.textPrimary }} className="font-black text-xl">₱{tx.amount?.toLocaleString()}</Text>
          </TouchableOpacity>

          {/* Badges: Expired, Member Request, Category, Urgency */}
          <View className="flex-row items-center gap-2 mb-3 flex-wrap">
            {expired && (
              <View
                style={{
                  backgroundColor: colors.errorBg,
                  borderColor: colors.errorBorder,
                }}
                className="px-2.5 py-0.5 rounded-full border flex-row items-center"
              >
                <Ionicons name="alert-circle" size={10} color={colors.error} style={{ marginRight: 3 }} />
                <Text style={{ color: colors.error }} className="text-[10px] font-extrabold">
                  Expired{deadlineLabel ? ` · ${deadlineLabel}` : ''}
                </Text>
              </View>
            )}
            {tx.status === 'requested' && (
              <View
                style={{
                  backgroundColor: colors.warningBg,
                  borderColor: colors.warningBorder,
                }}
                className="px-2.5 py-0.5 rounded-full border flex-row items-center"
              >
                <Ionicons name="time" size={10} color={colors.warning} style={{ marginRight: 3 }} />
                <Text style={{ color: colors.warning }} className="text-[10px] font-bold">Member Request (Level 3)</Text>
              </View>
            )}
            {tx.category && (
              <View style={{ backgroundColor: colors.surface, borderColor: colors.border }} className="px-2.5 py-0.5 rounded-full border">
                <Text style={{ color: colors.textSecondary }} className="text-[10px] font-bold">{tx.category}</Text>
              </View>
            )}
            {tx.urgency && tx.urgency !== 'low' && (
              <View
                style={{
                  backgroundColor: tx.urgency === 'high' || tx.urgency === 'critical' ? colors.errorBg : colors.warningBg,
                  borderColor: tx.urgency === 'high' || tx.urgency === 'critical' ? colors.errorBorder : colors.warningBorder,
                }}
                className="px-2.5 py-0.5 rounded-full border"
              >
                <Text
                  style={{
                    color: tx.urgency === 'high' || tx.urgency === 'critical' ? colors.error : colors.warning,
                  }}
                  className="text-[10px] font-extrabold uppercase"
                >
                  {tx.urgency}
                </Text>
              </View>
            )}
          </View>

          {/* Approval Threshold Progress Bar or Member Request Stage */}
          {tx.status === 'requested' ? (
            <View style={{ backgroundColor: colors.warningBg, borderColor: colors.warningBorder }} className="p-3 rounded-2xl border mb-3">
              <View className="flex-row justify-between items-center">
                <View className="flex-row items-center gap-1.5">
                  <Ionicons name="shield-outline" size={14} color={colors.warning} />
                  <Text style={{ color: colors.warning }} className="text-xs font-bold">Stage 1: Officer Review</Text>
                </View>
                <Text style={{ color: colors.textSecondary }} className="text-xs">
                  {tx.amount >= (tx.organization?.highValueThreshold || 10000) ? "Promotes to Multi-Sig" : "Direct Execution"}
                </Text>
              </View>
            </View>
          ) : (
            <View style={{ backgroundColor: colors.surface, borderColor: colors.borderSubtle }} className="p-3 rounded-2xl border mb-3">
              <View className="flex-row justify-between items-center mb-1.5">
                <View className="flex-row items-center gap-1.5">
                  <Ionicons name="shield-checkmark-outline" size={14} color={colors.textPrimary} />
                  <Text style={{ color: colors.textSecondary }} className="text-xs font-semibold">Approval Progress</Text>
                </View>
                <Text style={{ color: colors.textPrimary }} className="text-xs font-extrabold">
                  {currentApprovals} of {requiredApprovals} Signed
                </Text>
              </View>
              <View style={{ height: 6, backgroundColor: colors.cardGlass, borderRadius: 999, overflow: 'hidden' }}>
                <View style={{ width: `${pct}%`, height: '100%', backgroundColor: pct >= 100 ? colors.success : colors.primary, borderRadius: 999 }} />
              </View>
            </View>
          )}

          {/* Expired notice, Already voted banner, Maker-Checker notice, or Action Buttons */}
          {expired ? (
            <View className="gap-2.5">
              <View
                style={{
                  backgroundColor: colors.errorBg,
                  borderColor: colors.errorBorder,
                }}
                className="flex-row items-center px-3 py-2.5 rounded-2xl border"
              >
                <Ionicons name="time-outline" size={15} color={colors.error} style={{ marginRight: 6 }} />
                <Text style={{ color: colors.error }} className="font-bold text-xs flex-1">
                  7-day approval window expired{deadlineLabel ? ` on ${deadlineLabel}` : ''}. Submit a new request if still needed.
                </Text>
              </View>
              <TouchableOpacity
                style={{
                  backgroundColor: colors.errorBg,
                  borderColor: colors.errorBorder,
                  borderWidth: 1,
                  paddingVertical: 11,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexDirection: 'row',
                }}
                activeOpacity={0.75}
                onPress={() => promptConfirmation(tx, 'rejected')}
                disabled={signingTxId === tx._id}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Dismiss expired transaction"
              >
                <Ionicons name="close-circle" size={16} color={colors.error} style={{ marginRight: 6 }} />
                <Text style={{ color: colors.error }} className="font-bold text-xs">Dismiss Expired Request</Text>
              </TouchableOpacity>
            </View>
          ) : hasVoted ? (
            <View
              style={{
                backgroundColor: voteAction === 'rejected' ? colors.errorBg : colors.anchorDark,
                borderColor: voteAction === 'rejected' ? colors.errorBorder : 'rgba(158, 252, 101, 0.30)',
              }}
              className="flex-row items-center justify-center p-2.5 rounded-full border"
            >
              <Ionicons
                name={voteAction === 'rejected' ? 'close-circle' : 'checkmark-circle'}
                size={16}
                color={voteAction === 'rejected' ? colors.error : colors.accentLime}
                style={{ marginRight: 6 }}
              />
              <Text
                style={{ color: voteAction === 'rejected' ? colors.error : colors.accentLime }}
                className="font-bold text-xs"
              >
                You already voted ({voteAction === 'rejected' ? 'Rejected' : 'Approved'})
              </Text>
            </View>
          ) : submittedByCurrentUser ? (
            <View className="gap-2.5">
              <View
                style={{
                  backgroundColor: colors.warningBg,
                  borderColor: colors.warningBorder,
                }}
                className="flex-row items-center justify-center px-3 py-2.5 rounded-2xl border"
              >
                <Ionicons name="shield-half" size={15} color={colors.warning} style={{ marginRight: 6 }} />
                <Text style={{ color: colors.warning }} className="font-bold text-xs flex-1">
                  Submitted by you · Another officer must approve (Maker-Checker)
                </Text>
              </View>
              <TouchableOpacity
                style={{
                  backgroundColor: colors.errorBg,
                  borderColor: colors.errorBorder,
                  borderWidth: 1,
                  paddingVertical: 11,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexDirection: 'row',
                }}
                activeOpacity={0.75}
                onPress={() => promptConfirmation(tx, 'rejected')}
                disabled={signingTxId === tx._id}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Reject own transaction"
              >
                <Ionicons name="close-circle" size={16} color={colors.error} style={{ marginRight: 6 }} />
                <Text style={{ color: colors.error }} className="font-bold text-xs">Cancel / Reject Request</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View className="flex-row gap-3">
              <TouchableOpacity 
                style={{
                  backgroundColor: colors.errorBg,
                  borderColor: colors.errorBorder,
                  flex: 1,
                  borderWidth: 1,
                  paddingVertical: 12,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexDirection: 'row',
                }}
                activeOpacity={0.75}
                onPress={() => promptConfirmation(tx, 'rejected')}
                disabled={signingTxId === tx._id}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Reject transaction"
              >
                <Ionicons name="close-circle" size={17} color={colors.error} style={{ marginRight: 6 }} />
                <Text style={{ color: colors.error }} className="font-bold">Reject</Text>
              </TouchableOpacity>

              <TouchableOpacity 
                style={{
                  backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
                  flex: 1,
                  paddingVertical: 12,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexDirection: 'row',
                }}
                activeOpacity={0.8}
                onPress={() => promptConfirmation(tx, 'approved')}
                disabled={signingTxId === tx._id}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Approve transaction"
              >
                {signingTxId === tx._id ? (
                  <ActivityIndicator size="small" color={isDark ? '#0b0b0c' : colors.accentLime} />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Ionicons name="checkmark-circle" size={17} color={isDark ? '#0b0b0c' : colors.accentLime} style={{ marginRight: 6 }} />
                    <Text style={{ color: isDark ? '#0b0b0c' : colors.accentLime }} className="font-extrabold">
                      {tx.status === 'requested' ? 'Approve Request' : 'Approve'}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </SwipeableApprovalCard>
    );
  };

  const isSignedByMe = (tx: any) => {
    if (tx.hasVoted) return true;
    if (tx.approvedBy?.some((a: any) => {
      const aId = a._id || a.id;
      const aWallet = a.walletAddress?.toLowerCase();
      return (
        (currentUserId && aId && aId.toString() === currentUserId.toString()) ||
        (userWallet && aWallet && aWallet === userWallet)
      );
    })) return true;
    if (tx.approvals?.some((a: any) => {
      const approverId = a.approver?._id || a.approver?.id || a.approver;
      const approverWallet = a.walletAddress?.toLowerCase();
      return (
        (currentUserId && approverId && approverId.toString() === currentUserId.toString()) ||
        (userWallet && approverWallet && approverWallet === userWallet)
      );
    })) return true;
    return false;
  };

  const isWaitingForOtherOfficers = (tx: any) => isSignedByMe(tx) || isSubmittedByMe(tx);

  const isUrgent = (tx: any) => {
    const u = (tx.urgency || '').toLowerCase();
    return u === 'high' || u === 'critical' || u === 'urgent';
  };

  const needsMySignCount = pendingTx.filter((tx) => !isWaitingForOtherOfficers(tx) && !isApprovalExpired(tx)).length;
  const awaitingOthersCount = pendingTx.filter((tx) => isWaitingForOtherOfficers(tx) && !isApprovalExpired(tx)).length;
  const urgentCount = pendingTx.filter((tx) => isUrgent(tx)).length;
  const allCount = pendingTx.length;

  const filteredTx = pendingTx.filter((tx) => {
    if (filterTab === 'needs_my_sign' && (isWaitingForOtherOfficers(tx) || isApprovalExpired(tx))) return false;
    if (filterTab === 'awaiting_others' && (!isWaitingForOtherOfficers(tx) || isApprovalExpired(tx))) return false;
    if (filterTab === 'urgent' && !isUrgent(tx)) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const descMatch = (tx.description || '').toLowerCase().includes(q);
      const requesterMatch = (tx.submittedBy?.displayName || '').toLowerCase().includes(q);
      const catMatch = (tx.category || '').toLowerCase().includes(q);
      const amountMatch = (tx.amount || '').toString().includes(q);
      if (!descMatch && !requesterMatch && !catMatch && !amountMatch) return false;
    }
    return true;
  });

  return (
    <View style={{ backgroundColor: colors.background }} className="flex-1">
      {/* Header & Org Switcher */}
      <View 
        style={{ 
          paddingTop: (insets.top || 0) + 12,
          backgroundColor: colors.background,
          borderBottomColor: colors.borderSubtle,
        }}
        className="pb-3 px-4 border-b z-10"
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <View>
            <Text style={{ color: colors.textPrimary }} className="text-2xl font-bold">
              Inbox & Approvals
            </Text>
            <Text style={{ color: colors.textMuted }} className="text-xs mt-0.5">
              Review and sign multi-sig requests
            </Text>
          </View>
        </View>
        
        {organizations.length > 0 && (
          <TouchableOpacity
            onPress={() => {
              triggerLightHaptic();
              setShowOrgSheet(true);
            }}
            activeOpacity={0.75}
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 14,
              paddingHorizontal: 14,
              paddingVertical: 10,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              shadowColor: '#000',
              shadowOffset: { width: 0, height: 1 },
              shadowOpacity: 0.05,
              shadowRadius: 3,
              elevation: 2,
            }}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Select organization"
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 10 }}>
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 10,
                  backgroundColor: colors.primaryMuted,
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginRight: 10,
                  borderWidth: 1,
                  borderColor: colors.primary + '25',
                }}
              >
                <Ionicons name="business" size={16} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textMuted, fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                  Selected Organization
                </Text>
                <Text
                  style={{ color: colors.textPrimary, fontSize: 14, fontWeight: '700' }}
                  numberOfLines={1}
                >
                  {organizations.find((o) => o._id === activeOrgId)?.name || 'Select Organization'}
                </Text>
              </View>
            </View>

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: colors.primaryMuted,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.primary + '25',
              }}
            >
              <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '700', marginRight: 4 }}>
                Switch
              </Text>
              <Ionicons name="chevron-down" size={14} color={colors.primary} />
            </View>
          </TouchableOpacity>
        )}
      </View>

      {!isAdmin ? (
        <View 
          style={{ backgroundColor: colors.surface, borderColor: colors.errorBorder }}
          className="p-6 rounded-3xl border items-center justify-center m-4 mt-10 shadow-sm"
        >
          <Ionicons name="lock-closed" size={40} color={colors.error} className="mb-4" />
          <Text style={{ color: colors.error }} className="text-center font-bold text-lg">Access Restricted</Text>
          <Text style={{ color: colors.textSecondary }} className="text-center text-sm mt-2">
            Only DAO Admins and Managers (Role Level 1 & 2) can access the Approvals Inbox.
          </Text>
        </View>
      ) : loading ? (
        <View className="p-4 pt-6">
          <SkeletonTransactionList count={4} />
        </View>
      ) : (
        <Animated.View style={{ flex: 1, opacity: fadeAnim }}>
          <FlatList
            data={filteredTx}
            keyExtractor={(item) => item._id}
            renderItem={renderTransactionCard}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
            refreshControl={
              <RefreshControl 
                refreshing={refreshing} 
                onRefresh={onRefresh} 
                tintColor={colors.primary}
                colors={[colors.primary]}
              />
            }
            ListHeaderComponent={
              <View className="mb-3">
                {/* Search Bar */}
                <View
                  style={{
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                    borderRadius: 999,
                  }}
                  className="flex-row items-center px-4 py-2.5 border mb-3"
                >
                  <Ionicons name="search" size={18} color={colors.textMuted} />
                  <TextInput
                    placeholder="Search requests, category, amount..."
                    placeholderTextColor={colors.inputPlaceholder}
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    style={{ color: colors.textPrimary }}
                    className="flex-1 ml-2.5 text-sm"
                  />
                  {searchQuery.length > 0 && (
                    <TouchableOpacity
                      onPress={() => setSearchQuery('')}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    >
                      <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                    </TouchableOpacity>
                  )}
                </View>

                {/* Filter Tabs Pills (Horizontal Scroll) */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
                >
                  {[
                    { key: 'needs_my_sign', label: 'Needs My Sign', icon: 'flash-outline', count: needsMySignCount },
                    { key: 'awaiting_others', label: 'Awaiting Others', icon: 'time-outline', count: awaitingOthersCount },
                    { key: 'urgent', label: 'Urgent', icon: 'alert-circle-outline', count: urgentCount },
                    { key: 'all', label: 'All Pending', icon: 'file-tray-full-outline', count: allCount },
                  ].map((tab) => {
                    const isSelected = filterTab === tab.key;
                    return (
                      <TouchableOpacity
                        key={tab.key}
                        onPress={() => {
                          triggerLightHaptic();
                          setFilterTab(tab.key as any);
                        }}
                        activeOpacity={0.75}
                        style={{
                          backgroundColor: isSelected ? colors.primary : colors.surface,
                          borderColor: isSelected ? colors.primary : colors.border,
                          borderWidth: 1,
                          paddingVertical: 7,
                          paddingHorizontal: 13,
                          borderRadius: 999,
                          flexDirection: 'row',
                          alignItems: 'center',
                        }}
                      >
                        <Ionicons
                          name={tab.icon as any}
                          size={13}
                          color={isSelected ? colors.textInverse : colors.textSecondary}
                          style={{ marginRight: 4 }}
                        />
                        <Text
                          style={{
                            color: isSelected ? colors.textInverse : colors.textSecondary,
                            fontWeight: isSelected ? '800' : '600',
                            fontSize: 12,
                          }}
                        >
                          {tab.label}
                        </Text>
                        <View
                          style={{
                            backgroundColor: isSelected
                              ? isDark
                                ? 'rgba(11, 11, 12, 0.22)'
                                : 'rgba(255, 255, 255, 0.22)'
                              : colors.cardGlass,
                            paddingHorizontal: 6,
                            paddingVertical: 1,
                            borderRadius: 999,
                            marginLeft: 5,
                          }}
                        >
                          <Text
                            style={{
                              color: isSelected ? colors.textInverse : colors.textMuted,
                              fontSize: 10,
                              fontWeight: '800',
                            }}
                          >
                            {tab.count}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            }
            ListEmptyComponent={
              allCount === 0 ? (
                <View 
                  style={{ backgroundColor: colors.surface, borderColor: colors.border }}
                  className="p-6 rounded-3xl border items-center justify-center mt-6 shadow-sm"
                >
                  <Ionicons name="checkmark-done-circle" size={48} color={colors.success} className="mb-3" />
                  <Text style={{ color: colors.textPrimary }} className="text-center font-bold text-base">Inbox Zero!</Text>
                  <Text style={{ color: colors.textSecondary }} className="text-center text-xs mt-1.5 leading-4">
                    There are no pending budget requests requiring approval in this organization.
                  </Text>
                </View>
              ) : (
                <View 
                  style={{ backgroundColor: colors.surface, borderColor: colors.border }}
                  className="py-10 px-6 rounded-2xl border items-center justify-center mt-2"
                >
                  <Ionicons name="file-tray-outline" size={44} color={colors.textMuted} />
                  <Text style={{ color: colors.textPrimary }} className="mt-3 font-bold text-sm">
                    No requests matching this filter
                  </Text>
                  <Text style={{ color: colors.textSecondary }} className="mt-1 text-xs text-center">
                    {searchQuery ? `No results match "${searchQuery}"` : 'Try selecting "All Pending" to view all requests.'}
                  </Text>
                </View>
              )
            }
          />
        </Animated.View>
      )}

      {/* Confirmation Bottom Sheet */}
      <ApprovalConfirmModal
        visible={confirmModalVisible}
        tx={targetTx}
        action={targetAction}
        onConfirm={handleExecuteSign}
        onClose={() => setConfirmModalVisible(false)}
        isSigning={Boolean(signingTxId)}
      />

      {/* Celebration Overlay Modal */}
      <SuccessCelebrationModal
        visible={celebration.visible}
        title={celebration.title}
        subtitle={celebration.subtitle}
        onDismiss={() => setCelebration({ visible: false, title: '' })}
      />

      {/* Organization Selection Drawer */}
      <OrgBottomSheet
        visible={showOrgSheet}
        onClose={() => setShowOrgSheet(false)}
        organizations={organizations}
        activeOrgId={activeOrgId}
        onSelectOrg={(orgId) => {
          setActiveOrgId(orgId);
          setShowOrgSheet(false);
        }}
      />

      {/* D-6 / H-03 App PIN Fallback Modal when hardware biometrics unavailable */}
      <PinPromptModal
        visible={pinModalVisible}
        title="Verify App PIN"
        subtitle="Enter your 6-digit App PIN to authorize this signature."
        onSuccess={() => {
          setPinModalVisible(false);
          pinResolverRef.current?.(true);
          pinResolverRef.current = null;
        }}
        onCancel={() => {
          setPinModalVisible(false);
          pinResolverRef.current?.(false);
          pinResolverRef.current = null;
        }}
      />
    </View>
  );
}


