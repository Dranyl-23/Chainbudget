import React, { useEffect, useState, useRef, useMemo } from 'react';
import {
  View,
  Text,
  SectionList,
  TouchableOpacity,
  RefreshControl,
  Image,
  Alert,
  Modal,
  TextInput,
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import api from '../lib/api';
import { useRoute } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useOrg } from '../context/OrgContext';
import { useToast } from '../context/ToastContext';
import { useTheme } from '../context/ThemeContext';
import { SkeletonTransactionList } from '../components/SkeletonLoader';
import UserAvatar from '../components/UserAvatar';
import { triggerSuccessHaptic, triggerErrorHaptic } from '../lib/biometrics';
import { getCachedMembers, setCachedMembers } from '../lib/cache';

const ROLE_OPTIONS = [
  { level: 1, label: 'Executive Approver', desc: 'Full admin access' },
  { level: 2, label: 'Finance Officer', desc: 'Approve transactions' },
  { level: 3, label: 'Member', desc: 'Submit requests' },
  { level: 4, label: 'Viewer', desc: 'Read-only access' },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WALLET_RE = /^0x[a-fA-F0-9]{40}$/;

interface InviteLookupResult {
  found: boolean;
  displayName?: string;
  hasWallet?: boolean;
  alreadyMember?: boolean;
}

export default function MembersScreen() {
  const route = useRoute<any>();
  const { user } = useAuth();
  const { activeOrgId } = useOrg();
  const { showToast } = useToast();
  const { colors, isDark } = useTheme();
  const orgId = route.params?.orgId || activeOrgId;

  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Invite modal state
  const [inviteVisible, setInviteVisible] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [lookupResult, setLookupResult] = useState<InviteLookupResult | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [selectedRole, setSelectedRole] = useState(3);
  const [roleLabel, setRoleLabel] = useState('');
  const [inviting, setInviting] = useState(false);

  const lookupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lookupSeqRef = useRef<number>(0);
  const autoFilledNameRef = useRef<string>('');

  const resetInviteModal = () => {
    if (lookupTimer.current) {
      clearTimeout(lookupTimer.current);
      lookupTimer.current = null;
    }
    lookupSeqRef.current += 1;
    autoFilledNameRef.current = '';
    setIdentifier('');
    setDisplayName('');
    setLookupResult(null);
    setLookingUp(false);
    setSelectedRole(3);
    setRoleLabel('');
  };

  useEffect(() => {
    return () => {
      if (lookupTimer.current) {
        clearTimeout(lookupTimer.current);
      }
      lookupSeqRef.current += 1;
    };
  }, []);

  // Android BackHandler for modal
  useEffect(() => {
    const onBackPress = () => {
      if (inviteVisible) {
        setInviteVisible(false);
        resetInviteModal();
        return true;
      }
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => sub.remove();
  }, [inviteVisible]);

  // Get current user's role in this org
  const myMembership = user?.memberships?.find(
    (m: any) => (m.organization?._id || m.organization) === orgId
  );
  const myRole = myMembership?.roleLevel || 4;
  const canManage = myRole <= 1 || (user as any)?.isSuperAdmin;

  useEffect(() => {
    if (orgId) {
      // Instant cache snapshot
      getCachedMembers(orgId).then((cached) => {
        if (cached && cached.length > 0) {
          setMembers(cached);
          setLoading(false);
        }
      });
      fetchMembers();
    } else {
      setLoading(false);
    }
  }, [orgId]);

  const fetchMembers = async () => {
    try {
      const res = await api.get(`/users/${orgId}/members`);
      const data = Array.isArray(res.data) ? res.data : res.data.members || [];
      setMembers(data);
      setCachedMembers(orgId, data);
    } catch (err) {
      console.error('Failed to fetch members:', err);
    } finally {
      setLoading(false);
    }
  };


  const onRefresh = () => {
    setRefreshing(true);
    fetchMembers().then(() => setRefreshing(false));
  };

  const copyAddress = async (addr: string) => {
    if (!addr) return;
    await Clipboard.setStringAsync(addr);
    showToast('Member wallet address copied', 'info');
  };

  const handleIdentifierChange = (val: string) => {
    setIdentifier(val);
    if (lookupTimer.current) {
      clearTimeout(lookupTimer.current);
      lookupTimer.current = null;
    }

    const trimmed = val.trim();
    const isValidLookup = Boolean(orgId) && (WALLET_RE.test(trimmed) || EMAIL_RE.test(trimmed));

    if (!isValidLookup) {
      lookupSeqRef.current += 1;
      setLookingUp(false);
      setLookupResult(null);
      if (autoFilledNameRef.current) {
        const prevAuto = autoFilledNameRef.current;
        autoFilledNameRef.current = '';
        setDisplayName((prev) => (prev === prevAuto ? '' : prev));
      }
      return;
    }

    const seq = ++lookupSeqRef.current;
    lookupTimer.current = setTimeout(async () => {
      setLookingUp(true);
      try {
        let data: InviteLookupResult | null = null;
        try {
          const res = await api.get<InviteLookupResult>(`/users/${orgId}/invite-lookup`, {
            params: { identifier: trimmed },
          });
          data = res.data || { found: false };
        } catch (primaryErr: any) {
          if (primaryErr?.response?.status === 404) {
            const fallbackUrl = WALLET_RE.test(trimmed)
              ? `/users/by-wallet/${encodeURIComponent(trimmed)}`
              : `/users/by-email/${encodeURIComponent(trimmed)}`;
            try {
              const fbRes = await api.get(fallbackUrl);
              const u = fbRes.data?.user || fbRes.data;
              const rawName = (u?.displayName || '').trim();
              const cleanName = rawName === 'New User' || rawName === 'New Member' ? '' : rawName;
              data = {
                found: Boolean(u),
                displayName: cleanName,
                hasWallet: Boolean(u?.walletAddress),
                alreadyMember: false,
              };
            } catch (fbErr: any) {
              if (fbErr?.response?.status === 404) {
                data = { found: false, displayName: '', hasWallet: false, alreadyMember: false };
              } else {
                throw fbErr;
              }
            }
          } else {
            throw primaryErr;
          }
        }

        if (seq !== lookupSeqRef.current) return;

        setLookupResult(data);

        if (data?.found) {
          const fetchedName = (data.displayName || '').trim();
          const prevAuto = autoFilledNameRef.current;
          autoFilledNameRef.current = fetchedName;
          setDisplayName((prev) => {
            const canOverwrite = !prev.trim() || prev === prevAuto;
            return canOverwrite ? fetchedName : prev;
          });
        } else if (autoFilledNameRef.current) {
          const prevAuto = autoFilledNameRef.current;
          autoFilledNameRef.current = '';
          setDisplayName((prev) => (prev === prevAuto ? '' : prev));
        }
      } catch {
        if (seq !== lookupSeqRef.current) return;
        setLookupResult(null);
      } finally {
        if (seq === lookupSeqRef.current) {
          setLookingUp(false);
        }
      }
    }, 400);
  };

  const handleInvite = async () => {
    if (!identifier.trim()) {
      showToast('Enter an email or wallet address.', 'warning');
      return;
    }
    setInviting(true);
    try {
      await api.post(`/users/${orgId}/invite`, {
        identifier: identifier.trim(),
        displayName: displayName.trim() || undefined,
        roleLevel: selectedRole,
        roleLabel: roleLabel.trim() || undefined,
      });
      showToast('Member invited successfully!', 'success');
      setInviteVisible(false);
      resetInviteModal();
      fetchMembers();
    } catch (err: any) {
      showToast(err.response?.data?.error || 'Failed to invite member.', 'error');
    } finally {
      setInviting(false);
    }
  };

  const handleRemove = (item: any) => {
    const userObj = item.user || item;
    const memberId = userObj._id || item._id;
    const name = userObj.displayName || userObj.email || 'this member';

    if (memberId === (user as any)?._id || memberId === (user as any)?.id) {
      showToast('You cannot remove yourself from the organization.', 'warning');
      return;
    }

    Alert.alert('Remove Member', `Remove ${name} from the organization?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          try {
            await api.delete(`/users/${orgId}/members/${memberId}`);
            showToast(`${name} removed from organization`, 'info');
            fetchMembers();
          } catch (err: any) {
            showToast(err.response?.data?.error || 'Failed to remove member.', 'error');
          }
        },
      },
    ]);
  };

  const getRoleBadge = (roleLevel: number, customLabel?: string) => {
    if (customLabel) {
      return {
        label: customLabel,
        bg: colors.anchorDark,
        text: colors.accentLime,
        border: 'rgba(158, 252, 101, 0.30)',
      };
    }
    switch (roleLevel) {
      case 1:
        return { label: 'Founder (L1)', bg: colors.anchorDark, text: colors.accentLime, border: 'rgba(158, 252, 101, 0.30)' };
      case 2:
        return {
          label: 'Manager (L2)',
          bg: isDark ? 'rgba(253, 229, 137, 0.16)' : colors.accentYellow,
          text: isDark ? colors.accentYellow : '#0b0b0c',
          border: isDark ? 'rgba(253, 229, 137, 0.35)' : 'rgba(18, 32, 32, 0.15)',
        };
      case 3:
        return {
          label: 'Core (L3)',
          bg: isDark ? 'rgba(255, 188, 252, 0.16)' : colors.accentPink,
          text: isDark ? colors.accentPink : '#0b0b0c',
          border: isDark ? 'rgba(255, 188, 252, 0.35)' : 'rgba(18, 32, 32, 0.15)',
        };
      default:
        return { label: 'Member', bg: colors.cardGlass, text: colors.textSecondary, border: colors.borderSubtle };
    }
  };

  const renderItem = ({ item }: { item: any }) => {
    const userObj = item.user || item;
    const displayName = userObj.displayName || userObj.name || userObj.email?.split('@')[0] || 'DAO Member';
    const wallet = userObj.walletAddress || '';
    const avatarUrl = userObj.avatarUrl;
    const membership = userObj.memberships?.find(
      (m: any) => (m.organization?._id || m.organization?.toString() || m.organization) === orgId
    ) || item.membership || {};
    const roleLevel = membership.roleLevel || item.roleLevel || userObj.roleLevel || 3;
    const rl = membership.roleLabel || item.roleLabel;
    const hasSBT = Boolean(membership.hasSBT || item.hasSBT || userObj.hasSBT);
    const badge = getRoleBadge(roleLevel, rl);

    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => wallet && copyAddress(wallet)}
        onLongPress={() => canManage && handleRemove(item)}
        style={{ backgroundColor: colors.surface, borderColor: colors.border }}
        className="flex-row items-center p-4 rounded-2xl border mb-3 shadow-sm"
      >
        <UserAvatar
          avatarUrl={avatarUrl}
          displayName={displayName}
          size={48}
          shape="squircle"
          borderColor={colors.border}
          borderWidth={1}
          backgroundColor={isDark ? 'rgba(0,0,0,0.4)' : colors.backgroundSecondary}
          textColor={colors.primary}
          style={{ marginRight: 16 }}
        />

        <View className="flex-1 mr-2">
          <View className="flex-row items-center gap-1.5 mb-0.5">
            <Text style={{ color: colors.textPrimary }} className="font-bold text-base" numberOfLines={1}>
              {displayName}
            </Text>
            {hasSBT && (
              <View style={{ backgroundColor: colors.successBg, borderColor: colors.successBorder }}
                className="px-1.5 py-0.5 rounded-full border">
                <Text style={{ color: colors.success }} className="text-[8px] font-extrabold">SBT</Text>
              </View>
            )}
          </View>
          {wallet ? (
            <Text style={{ color: colors.textMuted }} className="text-xs font-mono" numberOfLines={1}>
              {wallet.slice(0, 8)}...{wallet.slice(-6)}
            </Text>
          ) : userObj.email ? (
            <Text style={{ color: colors.textMuted }} className="text-xs" numberOfLines={1}>{userObj.email}</Text>
          ) : (
            <Text style={{ color: colors.textMuted }} className="text-xs">No address linked</Text>
          )}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ backgroundColor: badge.bg, borderColor: badge.border }} className="px-3 py-1 rounded-full border">
            <Text style={{ color: badge.text }} className="font-bold text-[11px] uppercase">{badge.label}</Text>
          </View>
          {canManage && (
            <TouchableOpacity onPress={() => handleRemove(item)}>
              <Ionicons name="trash-outline" size={16} color={colors.error} />
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  const leadershipMembers = useMemo(() => {
    return members.filter((item) => {
      const userObj = item.user || item;
      const membership = userObj.memberships?.find(
        (m: any) => (m.organization?._id || m.organization?.toString() || m.organization) === orgId
      ) || item.membership || {};
      const roleLevel = membership.roleLevel || item.roleLevel || userObj.roleLevel || 3;
      return roleLevel <= 2;
    });
  }, [members, orgId]);

  const generalMembers = useMemo(() => {
    return members.filter((item) => {
      const userObj = item.user || item;
      const membership = userObj.memberships?.find(
        (m: any) => (m.organization?._id || m.organization?.toString() || m.organization) === orgId
      ) || item.membership || {};
      const roleLevel = membership.roleLevel || item.roleLevel || userObj.roleLevel || 3;
      return roleLevel > 2;
    });
  }, [members, orgId]);

  const sections = useMemo(() => {
    const list: any[] = [];
    if (leadershipMembers.length > 0) {
      list.push({
        id: 'leadership',
        title: 'Founder & Officers',
        subtitle: 'Organization leadership & transaction approvers',
        icon: 'shield-checkmark',
        color: colors.primary,
        data: leadershipMembers,
      });
    }
    if (generalMembers.length > 0) {
      list.push({
        id: 'members',
        title: 'DAO Members',
        subtitle: 'Active governance voters & contributors',
        icon: 'people',
        color: '#06B6D4',
        data: generalMembers,
      });
    }
    return list;
  }, [leadershipMembers, generalMembers, colors.primary]);

  const renderSectionHeader = ({ section }: { section: any }) => {
    const isFirst = section.id === 'leadership' || (sections.length > 0 && sections[0].id === section.id);
    return (
      <View style={{ backgroundColor: colors.background, paddingBottom: 8, paddingTop: isFirst ? 4 : 16 }}>
        {!isFirst && (
          <View style={{ height: 1, backgroundColor: colors.border, marginBottom: 14, opacity: 0.7 }} />
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name={section.icon} size={15} color={section.color} />
            <Text style={{ color: colors.textPrimary, fontSize: 13, fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase' }}>
              {section.title}
            </Text>
          </View>
          <View style={{ backgroundColor: section.color + '20', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1, borderColor: section.color + '40' }}>
            <Text style={{ color: section.color, fontSize: 11, fontWeight: '800' }}>
              {section.data.length}
            </Text>
          </View>
        </View>
        <Text style={{ color: colors.textMuted, fontSize: 11, marginBottom: 4 }}>
          {section.subtitle}
        </Text>
      </View>
    );
  };

  return (
    <View style={{ backgroundColor: colors.background }} className="flex-1">
      {loading ? (
        <View className="p-4 pt-6">
          <SkeletonTransactionList count={6} />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item, index) => item._id || item.user?._id || index.toString()}
          renderItem={renderItem}
          renderSectionHeader={renderSectionHeader}
          stickySectionHeadersEnabled={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh}
              tintColor={colors.primary} colors={[colors.primary]} />
          }
          ListHeaderComponent={canManage ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
              <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                Long-press or tap{' '}
              </Text>
              <Ionicons name="trash-outline" size={13} color={colors.error} style={{ marginHorizontal: 2 }} />
              <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                {' '}to remove a member.
              </Text>
            </View>
          ) : undefined}
          ListEmptyComponent={
            <View className="items-center justify-center py-12">
              <Ionicons name="people-outline" size={50} color={colors.textMuted} />
              <Text style={{ color: colors.textSecondary }} className="font-medium text-center mt-4">
                No members found in this organization.
              </Text>
            </View>
          }
        />
      )}

      {/* Invite FAB */}
      {canManage && (
        <TouchableOpacity
          onPress={() => {
            resetInviteModal();
            setInviteVisible(true);
          }}
          activeOpacity={0.85}
          style={{
            position: 'absolute', bottom: 24, right: 24,
            width: 56, height: 56, borderRadius: 28,
            backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
            justifyContent: 'center', alignItems: 'center',
            shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.25, shadowRadius: 6, elevation: 5,
          }}
        >
          <Ionicons name="person-add" size={23} color={isDark ? '#0b0b0c' : colors.accentLime} />
        </TouchableOpacity>
      )}

      {/* Invite Modal */}
      <Modal
        visible={inviteVisible}
        animationType="slide"
        transparent
        onRequestClose={() => {
          setInviteVisible(false);
          resetInviteModal();
        }}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}
        >
          <TouchableOpacity
            activeOpacity={1}
            onPress={() => {
              setInviteVisible(false);
              resetInviteModal();
            }}
            style={{ flex: 1 }}
          />
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              maxHeight: '85%',
              borderWidth: 1,
              borderColor: colors.border,
              overflow: 'hidden',
            }}
          >
            <KeyboardAwareScrollView
              enableOnAndroid
              extraScrollHeight={Platform.OS === 'android' ? 30 : 20}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: 24, paddingBottom: 40 }}
            >
              {/* Header */}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <View>
                  <Text style={{ color: colors.textPrimary, fontSize: 20, fontWeight: '800' }}>Invite Member</Text>
                  <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>Add team member to organization</Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setInviteVisible(false);
                    resetInviteModal();
                  }}
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    backgroundColor: colors.cardGlass,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Ionicons name="close" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              {/* Email / Wallet Input */}
              <Text style={{ color: colors.textSecondary, fontWeight: '600', marginBottom: 6 }}>Email or Wallet Address</Text>
              <View style={{ position: 'relative', marginBottom: 8 }}>
                <TextInput
                  style={{
                    backgroundColor: colors.background,
                    color: colors.textPrimary,
                    borderColor: colors.border,
                    borderWidth: 1,
                    borderRadius: 12,
                    padding: 14,
                    paddingRight: 40,
                    fontSize: 14,
                  }}
                  placeholder="user@email.com or 0x..."
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={identifier}
                  onChangeText={handleIdentifierChange}
                />
                {lookingUp && <ActivityIndicator size="small" color={colors.primary} style={{ position: 'absolute', right: 12, top: 16 }} />}
              </View>
              {lookupResult?.found ? (
                <View style={{
                  backgroundColor: colors.successBg, borderColor: colors.successBorder, borderWidth: 1,
                  borderRadius: 12, padding: 12, marginBottom: 14, flexDirection: 'row', alignItems: 'center',
                }}>
                  <Ionicons name="checkmark-circle" size={18} color={colors.success} style={{ marginRight: 8 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.success, fontWeight: '700', fontSize: 13 }}>
                      {lookupResult.alreadyMember
                        ? `Already a member${lookupResult.displayName ? ` (${lookupResult.displayName})` : ''}`
                        : `Registered user: ${lookupResult.displayName || 'ChainBudget account'}`}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 1 }}>
                      {lookupResult.alreadyMember
                        ? 'Submitting will update their access level and title.'
                        : lookupResult.hasWallet
                          ? 'Wallet linked — they will be added immediately.'
                          : 'An invite link will be sent to complete setup.'}
                    </Text>
                  </View>
                </View>
              ) : lookupResult && !lookupResult.found ? (
                <Text style={{ color: colors.textMuted, fontSize: 11, marginBottom: 14 }}>
                  Not registered yet — an invite link will be sent when you add them.
                </Text>
              ) : (
                <Text style={{ color: colors.textMuted, fontSize: 11, marginBottom: 14 }}>
                  An invite link will be sent if they haven&apos;t linked a wallet yet.
                </Text>
              )}

              {/* Name Input (auto-populated when registered user is found) */}
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>Name</Text>
                {lookupResult?.found && Boolean(lookupResult.displayName) && displayName === lookupResult.displayName && (
                  <View style={{
                    backgroundColor: colors.anchorDark,
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 999,
                  }}>
                    <Text style={{ color: colors.accentLime, fontSize: 10, fontWeight: '700' }}>Auto-filled</Text>
                  </View>
                )}
              </View>
              <TextInput
                style={{
                  backgroundColor: colors.background,
                  color: colors.textPrimary,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 12,
                  padding: 14,
                  marginBottom: 16,
                  fontSize: 14,
                }}
                placeholder="e.g., Alfie Lynard"
                placeholderTextColor={colors.textMuted}
                value={displayName}
                onChangeText={setDisplayName}
              />

              {/* Role Selection */}
              <Text style={{ color: colors.textSecondary, fontWeight: '600', marginBottom: 8, marginTop: 4 }}>Access Level</Text>
              <View style={{ gap: 8, marginBottom: 16 }}>
                {ROLE_OPTIONS.map((r) => (
                  <TouchableOpacity
                    key={r.level}
                    onPress={() => setSelectedRole(r.level)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      padding: 12,
                      borderRadius: 12,
                      borderWidth: 1.5,
                      backgroundColor: selectedRole === r.level ? colors.primaryMuted : colors.background,
                      borderColor: selectedRole === r.level ? colors.primary : colors.border,
                    }}
                  >
                    <Ionicons
                      name={selectedRole === r.level ? 'radio-button-on' : 'radio-button-off'}
                      size={20}
                      color={selectedRole === r.level ? colors.primary : colors.textMuted}
                      style={{ marginRight: 10 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: 13 }}>
                        Level {r.level} — {r.label}
                      </Text>
                      <Text style={{ color: colors.textMuted, fontSize: 11, marginTop: 1 }}>{r.desc}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Position Title (optional) */}
              <Text style={{ color: colors.textSecondary, fontWeight: '600', marginBottom: 6 }}>Position Title (optional)</Text>
              <TextInput
                style={{
                  backgroundColor: colors.background,
                  color: colors.textPrimary,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 12,
                  padding: 14,
                  marginBottom: 24,
                  fontSize: 14,
                }}
                placeholder="e.g. Treasurer, Auditor, Officer"
                placeholderTextColor={colors.textMuted}
                value={roleLabel}
                onChangeText={setRoleLabel}
              />

              {/* Submit Button */}
              <TouchableOpacity
                onPress={handleInvite}
                disabled={inviting || !identifier.trim()}
                activeOpacity={0.85}
                style={{
                  backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
                  padding: 16,
                  borderRadius: 999,
                  alignItems: 'center',
                  opacity: (!identifier.trim() || inviting) ? 0.55 : 1,
                }}
              >
                {inviting
                  ? <ActivityIndicator color={isDark ? '#0b0b0c' : colors.accentLime} />
                  : <Text style={{ color: isDark ? '#0b0b0c' : colors.accentLime, fontWeight: '800', fontSize: 16 }}>Invite Member</Text>
                }
              </TouchableOpacity>
            </KeyboardAwareScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
