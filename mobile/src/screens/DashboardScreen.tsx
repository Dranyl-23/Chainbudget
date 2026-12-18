import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Image,
  Animated,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { triggerLightHaptic, triggerSuccessHaptic } from '../lib/biometrics';
import api, { resolveBackendAssetUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useOrg } from '../context/OrgContext';
import { useToast } from '../context/ToastContext';
import { useSocket } from '../context/SocketContext';
import { useTheme } from '../context/ThemeContext';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import UserAvatar from '../components/UserAvatar';
import {
  SkeletonBalanceCard,
  SkeletonBudgetList,
  SkeletonTransactionList,
} from '../components/SkeletonLoader';
import BudgetChart from '../components/BudgetChart';
import OrgBottomSheet from '../components/OrgBottomSheet';
import AnimatedCounter from '../components/AnimatedCounter';
import ScaleButton from '../components/ScaleButton';
import { getCachedDashboard, setCachedDashboard } from '../lib/cache';

export default function DashboardScreen() {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { user } = useAuth();
  const { organizations, activeOrgId, setActiveOrgId } = useOrg();
  const { showToast } = useToast();
  const { on } = useSocket();
  const { colors, isDark } = useTheme();
  const navigation = useNavigation<any>();

  // Dynamic layout calculations for responsive grid sizing across devices
  const numColumns = screenWidth >= 600 ? 4 : 3;
  const gridGap = 10;
  const totalPadding = 32; // px-4 (16 left + 16 right)
  const itemWidth = Math.floor((screenWidth - totalPadding - (numColumns - 1) * gridGap) / numColumns);


  const [budgets, setBudgets] = useState<any[]>([]);
  const [recentTransactions, setRecentTransactions] = useState<any[]>([]);
  const [personalBalance, setPersonalBalance] = useState<string>('0.0');

  const [viewMode, setViewMode] = useState<'treasury' | 'personal'>('treasury');
  const [refreshing, setRefreshing] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingContent, setLoadingContent] = useState(false);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [showOrgSheet, setShowOrgSheet] = useState(false);

  const fadeAnim = useRef(new Animated.Value(0)).current;

  const revealDashboard = () => {
    setLoadingInitial(false);
    Animated.timing(fadeAnim, { toValue: 1, duration: 220, useNativeDriver: true }).start();
  };

  // Load cached snapshot instantly on mount & fetch personal POL balance in background
  // without blocking initial Treasury card render (Polygon Amoy RPC can be 500-2000ms).
  useEffect(() => {
    let cancelled = false;
    getCachedDashboard()
      .then((cached) => {
        if (cancelled || !cached) return;
        if (!cached.activeOrgId || !activeOrgIdRef.current || cached.activeOrgId === activeOrgIdRef.current) {
          if (cached.budgets) setBudgets(cached.budgets);
          if (cached.recentTransactions) setRecentTransactions(cached.recentTransactions);
          revealDashboard();
        }
      })
      .catch(() => {});

    fetchPersonalBalance();
    return () => {
      cancelled = true;
    };
  }, []);

  // Reveal dashboard immediately once organizations are ready, and fetch org content in parallel
  useEffect(() => {
    if (activeOrgId) {
      revealDashboard();
      fetchOrgContent(activeOrgId);
    }
  }, [activeOrgId]);

  // Live WebSocket Subscription: Auto-update on new transactions, approvals, or notifications
  useEffect(() => {
    if (!activeOrgId) return;

    const unsubTx = on('transaction_updated', (data: any) => {
      if (!data?.orgId || data.orgId === activeOrgId) {
        fetchOrgContent(activeOrgId);
        triggerLightHaptic();
      }
    });

    const unsubNotif = on('new_notification', (data: any) => {
      if (!data?.orgId || data.orgId === activeOrgId) {
        setUnreadNotifCount((prev) => prev + 1);
        triggerLightHaptic();
      }
    });

    return () => {
      unsubTx();
      unsubNotif();
    };
  }, [activeOrgId, on]);

  const activeOrgIdRef = useRef<string | null>(activeOrgId);
  useEffect(() => { activeOrgIdRef.current = activeOrgId; }, [activeOrgId]);

  const fetchPersonalBalance = async () => {
    try {
      const res = await api.get('/users/me/balance');
      const bal = res.data.balance || '0.0';
      setPersonalBalance(bal);
    } catch {
      // Balance is non-critical; fail silently
    } finally {
      if (!activeOrgIdRef.current) {
        revealDashboard();
      }
    }
  };

  const fetchOrgContent = async (orgId: string) => {
    setLoadingContent(true);
    try {
      // Run all three org queries in parallel instead of sequentially (~3x faster)
      const [budgetRes, txRes, notifRes] = await Promise.allSettled([
        api.get(`/budget?orgId=${orgId}`),
        api.get(`/transactions?orgId=${orgId}&limit=5`),
        api.get(`/notifications?orgId=${orgId}`),
      ]);

      // Ignore stale responses if the user switched orgs mid-flight
      if (activeOrgIdRef.current && activeOrgIdRef.current !== orgId) return;

      let budgetData: any[] | undefined;
      if (budgetRes.status === 'fulfilled') {
        const list = budgetRes.value.data || [];
        budgetData = list;
        setBudgets(list);
      }

      let txData: any[] | undefined;
      if (txRes.status === 'fulfilled') {
        const raw = txRes.value.data;
        const list: any[] = raw.transactions || raw.data || (Array.isArray(raw) ? raw : []);
        txData = list;
        setRecentTransactions(list);
      }

      if (budgetData !== undefined || txData !== undefined) {
        setCachedDashboard({
          activeOrgId: orgId,
          ...(budgetData !== undefined ? { budgets: budgetData } : {}),
          ...(txData !== undefined ? { recentTransactions: txData } : {}),
        });
      }

      if (notifRes.status === 'fulfilled' && notifRes.value.data?.notifications) {
        const unread = notifRes.value.data.notifications.filter((n: any) => !n.isRead).length;
        setUnreadNotifCount(unread);
      }
    } catch (err: any) {
      console.warn('Failed to fetch org content:', err?.message || err);
    } finally {
      setLoadingContent(false);
      revealDashboard();
    }
  };

  const onRefresh = React.useCallback(() => {
    setRefreshing(true);
    triggerLightHaptic();
    const currentOrgId = activeOrgIdRef.current;
    Promise.all([
      fetchPersonalBalance(),
      currentOrgId ? fetchOrgContent(currentOrgId) : Promise.resolve(),
    ]).finally(() => {
      setRefreshing(false);
    });
  }, []);

  const activeOrg = organizations.find((o) => o._id === activeOrgId);

  return (
    <View style={{ backgroundColor: colors.background }} className="flex-1">
      {/* Top App Bar */}
      <View 
        style={{ 
          paddingTop: (insets.top || 0) + 16,
          backgroundColor: colors.background,
          borderBottomColor: colors.borderSubtle,
        }}
        className="pb-4 px-4 border-b z-10"
      >
        <View className="flex-row justify-between items-center mb-3">
          <View className="flex-row items-center">
            <UserAvatar
              avatarUrl={user?.avatarUrl}
              displayName={user?.displayName || 'User'}
              size={40}
              shape="circle"
              borderColor={colors.primary}
              borderWidth={1.5}
              backgroundColor={isDark ? 'rgba(0,0,0,0.4)' : colors.backgroundSecondary}
              textColor={colors.primary}
              style={{ marginRight: 12 }}
            />
            <View>
              <Text style={{ color: colors.textMuted }} className="text-xs font-semibold uppercase tracking-wider">Welcome back,</Text>
              <Text style={{ color: colors.textPrimary }} className="text-base font-bold">{user?.displayName || 'User'}</Text>
            </View>
          </View>

          <View className="flex-row items-center gap-2">
            {/* Org Group Chat Button */}
            <TouchableOpacity 
              onPress={() => {
                triggerLightHaptic();
                navigation.navigate('ChatInbox');
              }}
              style={{ backgroundColor: colors.surface, borderColor: colors.border }}
              className="w-10 h-10 rounded-full border items-center justify-center relative"
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Open Messenger Chat Inbox"
            >
              <Ionicons name="chatbubbles-outline" size={19} color={colors.textPrimary} />
            </TouchableOpacity>

            {/* Notifications Button */}
            <TouchableOpacity 
              onPress={() => {
                triggerLightHaptic();
                navigation.navigate('Notifications');
              }}
              style={{ backgroundColor: colors.surface, borderColor: colors.border }}
              className="w-10 h-10 rounded-full border items-center justify-center relative"
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="View notifications"
            >
              <Ionicons name="notifications-outline" size={19} color={colors.textPrimary} />
              {unreadNotifCount > 0 && (
                <View 
                  style={{ backgroundColor: colors.error, borderColor: colors.background }}
                  className="w-2.5 h-2.5 rounded-full absolute top-2 right-2 border-2" 
                />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {organizations.length > 0 ? (
          <TouchableOpacity
            onPress={() => {
              triggerLightHaptic();
              setShowOrgSheet(true);
            }}
            style={{ backgroundColor: colors.cardGlass, borderColor: colors.border }}
            className="flex-row items-center border rounded-full px-3 py-1.5 self-start shadow-sm"
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Switch organization. Current organization: ${activeOrg?.name || 'Select Org'}`}
          >
            {resolveBackendAssetUrl(activeOrg?.logoUrl) ? (
              <Image
                source={{ uri: resolveBackendAssetUrl(activeOrg?.logoUrl)! }}
                style={{ width: 18, height: 18, borderRadius: 9, marginRight: 6 }}
                resizeMode="cover"
              />
            ) : (
              <View style={{ backgroundColor: colors.primary }} className="w-2.5 h-2.5 rounded-full mr-2" />
            )}
            <Text style={{ color: colors.textPrimary }} className="font-medium mr-2">{activeOrg?.name || 'Select Org'}</Text>
            <Ionicons name="chevron-down" size={14} color={colors.textMuted} />
          </TouchableOpacity>
        ) : (
          <View 
            style={{ backgroundColor: colors.cardGlass, borderColor: colors.border }}
            className="px-4 py-2 rounded-full border self-start"
          >
            <Text style={{ color: colors.textMuted }} className="font-medium text-xs">No Organization</Text>
          </View>
        )}
      </View>

      {/* Main Content Area */}
      <ScrollView
        className="flex-1 px-4 mt-2"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {loadingInitial && organizations.length === 0 ? (
          <View className="py-6">
            <SkeletonBalanceCard />
            <SkeletonBudgetList />
            <SkeletonTransactionList count={4} />
          </View>
        ) : activeOrg ? (
          <Animated.View style={{ opacity: fadeAnim }}>
            {/* Balance Card Container (Overtake Signature Forest-Slate Anchor Card) */}
            {viewMode === 'treasury' ? (
              <View
                style={{
                  borderRadius: 28,
                  overflow: 'hidden',
                  marginBottom: 20,
                  backgroundColor: colors.anchorDark,
                  borderWidth: 1,
                  borderColor: 'rgba(158, 252, 101, 0.22)',
                  padding: 22,
                  minHeight: 220,
                  justifyContent: 'space-between',
                }}
              >
                {/* Decorative Subtle Overtake Geometric Orbs */}
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: -40,
                    right: -35,
                    width: 150,
                    height: 150,
                    borderRadius: 75,
                    backgroundColor: 'rgba(158, 252, 101, 0.08)',
                  }}
                />
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    bottom: -45,
                    right: 45,
                    width: 110,
                    height: 110,
                    borderRadius: 55,
                    backgroundColor: 'rgba(255, 188, 252, 0.06)',
                  }}
                />

                {/* Top Bar: Segmented Pill Toggle + Org Icon Button */}
                <View className="flex-row justify-between items-center mb-3">
                  <View
                    style={{
                      backgroundColor: colors.anchorDarkMuted,
                      borderColor: 'rgba(255, 255, 255, 0.12)',
                      borderWidth: 1,
                      borderRadius: 999,
                      padding: 3,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                  >
                    <TouchableOpacity
                      onPress={() => setViewMode('treasury')}
                      style={{
                        backgroundColor: colors.accentLime,
                        borderRadius: 999,
                        paddingHorizontal: 16,
                        paddingVertical: 7,
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={{ color: '#0b0b0c', fontSize: 12.5, fontWeight: '800' }}>Treasury</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setViewMode('personal')}
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 7,
                        borderRadius: 999,
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={{ color: 'rgba(255, 255, 255, 0.7)', fontSize: 12.5, fontWeight: '600' }}>Personal</Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    onPress={() => setShowOrgSheet(true)}
                    style={{
                      backgroundColor: colors.anchorDarkMuted,
                      borderColor: 'rgba(255, 255, 255, 0.14)',
                      borderWidth: 1,
                      borderRadius: 999,
                      width: 42,
                      height: 42,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="business" size={18} color={colors.accentLime} />
                  </TouchableOpacity>
                </View>

                {/* Middle: Organization Balance Display */}
                <View style={{ marginVertical: 6 }}>
                  <Text
                    style={{
                      color: colors.accentLime,
                      fontSize: 11,
                      fontWeight: '800',
                      letterSpacing: 0.7,
                      textTransform: 'uppercase',
                      lineHeight: 15,
                      marginBottom: 2,
                    }}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {activeOrg.name}
                  </Text>
                  <Text
                    style={{
                      color: '#b7bcbc',
                      fontSize: 10,
                      fontWeight: '700',
                      letterSpacing: 1.1,
                      textTransform: 'uppercase',
                      marginBottom: 4,
                    }}
                  >
                    Treasury Balance (PHP)
                  </Text>

                  <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                    <Text
                      style={{
                        fontSize: 30,
                        fontWeight: '800',
                        color: colors.accentLime,
                        marginTop: 7,
                        marginRight: 4,
                      }}
                    >
                      ₱
                    </Text>
                    <AnimatedCounter
                      value={Number(activeOrg.subsidyAmount) || 0}
                      prefix=""
                      style={{
                        fontSize: 48,
                        fontWeight: '900',
                        color: '#ffffff',
                        letterSpacing: -1.5,
                        fontVariant: ['tabular-nums'],
                      }}
                    />
                  </View>
                </View>

                {/* Bottom: Secured Vault Pill Badge */}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
                  <View
                    style={{
                      backgroundColor: 'rgba(158, 252, 101, 0.14)',
                      borderColor: 'rgba(158, 252, 101, 0.30)',
                      borderWidth: 1,
                      borderRadius: 999,
                      paddingHorizontal: 12,
                      paddingVertical: 6,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                  >
                    <Ionicons
                      name="shield-checkmark"
                      size={14}
                      color={colors.accentLime}
                      style={{ marginRight: 6 }}
                    />
                    <Text style={{ color: colors.accentLime, fontSize: 11.5, fontWeight: '800' }}>Secured Vault</Text>
                  </View>

                  <View
                    style={{
                      backgroundColor: colors.anchorDarkMuted,
                      borderColor: 'rgba(255, 255, 255, 0.10)',
                      borderWidth: 1,
                      borderRadius: 999,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                    }}
                  >
                    <Text style={{ color: '#b7bcbc', fontSize: 10.5, fontWeight: '700' }}>Polygon Amoy</Text>
                  </View>
                </View>
              </View>
            ) : (
              <View
                style={{
                  borderRadius: 28,
                  overflow: 'hidden',
                  marginBottom: 20,
                  backgroundColor: colors.obsidian,
                  borderWidth: 1,
                  borderColor: 'rgba(158, 252, 101, 0.22)',
                  padding: 20,
                  minHeight: 225,
                  justifyContent: 'space-between',
                }}
              >
                {/* Decorative Subtle Accent Glow */}
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: -35,
                    right: -35,
                    width: 140,
                    height: 140,
                    borderRadius: 70,
                    backgroundColor: 'rgba(253, 229, 137, 0.08)',
                  }}
                />

                {/* Top Bar: Segmented Pill Toggle + Wallet Icon Button */}
                <View className="flex-row justify-between items-center mb-3">
                  <View
                    style={{
                      backgroundColor: '#171718',
                      borderColor: 'rgba(255, 255, 255, 0.12)',
                      borderWidth: 1,
                      borderRadius: 999,
                      padding: 3,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                  >
                    <TouchableOpacity
                      onPress={() => setViewMode('treasury')}
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 7,
                        borderRadius: 999,
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={{ color: 'rgba(255, 255, 255, 0.7)', fontSize: 12.5, fontWeight: '600' }}>Treasury</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setViewMode('personal')}
                      style={{
                        backgroundColor: colors.accentLime,
                        borderRadius: 999,
                        paddingHorizontal: 16,
                        paddingVertical: 7,
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={{ color: '#0b0b0c', fontSize: 12.5, fontWeight: '800' }}>Personal</Text>
                    </TouchableOpacity>
                  </View>

                  <View
                    style={{
                      backgroundColor: '#171718',
                      borderColor: 'rgba(255, 255, 255, 0.14)',
                      borderWidth: 1,
                      borderRadius: 999,
                      width: 42,
                      height: 42,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Ionicons name="wallet" size={18} color={colors.accentLime} />
                  </View>
                </View>

                {/* Middle: POL Balance Display */}
                <View style={{ marginVertical: 4 }}>
                  <Text
                    style={{
                      color: colors.accentYellow,
                      fontSize: 11,
                      fontWeight: '800',
                      letterSpacing: 1.4,
                      textTransform: 'uppercase',
                      marginBottom: 2,
                    }}
                  >
                    YOUR BALANCE (POL)
                  </Text>

                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                    <AnimatedCounter
                      value={Number(personalBalance) || 0}
                      prefix=""
                      style={{
                        fontSize: 48,
                        fontWeight: '900',
                        color: '#ffffff',
                        letterSpacing: -1.5,
                        fontVariant: ['tabular-nums'],
                      }}
                    />
                    <Text
                      style={{
                        color: colors.accentLime,
                        fontSize: 22,
                        fontWeight: '900',
                        letterSpacing: 0.5,
                      }}
                    >
                      POL
                    </Text>
                  </View>
                </View>

                {/* Bottom Panels (Network & Copy Address) */}
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: 10,
                    gap: 8,
                  }}
                >
                  {/* Left: Network pill */}
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: '#171718',
                      borderColor: 'rgba(255, 255, 255, 0.10)',
                      borderWidth: 1,
                      borderRadius: 18,
                      paddingVertical: 8,
                      paddingHorizontal: 10,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                  >
                    <View
                      style={{
                        backgroundColor: 'rgba(158, 252, 101, 0.14)',
                        borderRadius: 10,
                        width: 32,
                        height: 32,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginRight: 8,
                      }}
                    >
                      <Ionicons name="cube-outline" size={16} color={colors.accentLime} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: '#8b8f8f', fontSize: 8.5, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' }}>
                        NETWORK
                      </Text>
                      <Text style={{ color: '#ffffff', fontSize: 11.5, fontWeight: '700' }} numberOfLines={1}>
                        Polygon Amoy
                      </Text>
                    </View>
                  </View>

                  {/* Right: Address pill with copy */}
                  <TouchableOpacity
                    style={{
                      flex: 1.3,
                      backgroundColor: '#171718',
                      borderColor: 'rgba(255, 255, 255, 0.10)',
                      borderWidth: 1,
                      borderRadius: 18,
                      paddingVertical: 8,
                      paddingHorizontal: 10,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                    activeOpacity={0.75}
                    onPress={async () => {
                      if (user?.walletAddress) {
                        await Clipboard.setStringAsync(user.walletAddress);
                        showToast('Wallet address copied to clipboard!', 'info');
                      }
                    }}
                  >
                    <View
                      style={{
                        backgroundColor: 'rgba(255, 188, 252, 0.14)',
                        borderRadius: 10,
                        width: 32,
                        height: 32,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginRight: 8,
                      }}
                    >
                      <Ionicons name="document-text-outline" size={16} color={colors.accentPink} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: '#8b8f8f', fontSize: 8.5, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' }}>
                        ADDRESS
                      </Text>
                      <Text style={{ color: '#ffffff', fontSize: 11.5, fontWeight: '700', fontFamily: 'monospace' }} numberOfLines={1}>
                        {user?.walletAddress
                          ? `${user.walletAddress.slice(0, 6)}...${user.walletAddress.slice(-4)}`
                          : '0x00...000'}
                      </Text>
                    </View>
                    <Ionicons name="copy-outline" size={15} color="#b7bcbc" style={{ marginLeft: 4 }} />
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* ── PRIMARY ACTION BAR (4 CORE ACTIONS) ── */}
            <View
              style={{
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderWidth: 1,
                borderRadius: 26,
                paddingVertical: 14,
                paddingHorizontal: 8,
                marginBottom: 20,
                flexDirection: 'row',
                justifyContent: 'space-around',
                alignItems: 'center',
              }}
            >
              {[
                {
                  id: 'request',
                  label: 'Request',
                  icon: 'paper-plane',
                  color: colors.accentLime,
                  bgColor: colors.anchorDark,
                  borderColor: 'rgba(158, 252, 101, 0.25)',
                  onPress: () => navigation.navigate('Transfer', { orgId: activeOrgId }),
                },
                {
                  id: 'receive',
                  label: 'Receive',
                  icon: 'qr-code',
                  color: '#0b0b0c',
                  bgColor: colors.accentLime,
                  borderColor: isDark ? 'transparent' : 'rgba(18, 32, 32, 0.16)',
                  onPress: () => navigation.navigate('Receive', { orgId: activeOrgId }),
                },
                {
                  id: 'reports',
                  label: 'Reports',
                  icon: 'bar-chart',
                  color: '#0b0b0c',
                  bgColor: colors.accentYellow,
                  borderColor: 'rgba(18, 32, 32, 0.10)',
                  onPress: () => navigation.navigate('Reports', { orgId: activeOrgId }),
                },
                {
                  id: 'history',
                  label: 'History',
                  icon: 'time',
                  color: '#0b0b0c',
                  bgColor: colors.accentPink,
                  borderColor: 'rgba(18, 32, 32, 0.10)',
                  onPress: () => navigation.navigate('History', { orgId: activeOrgId }),
                },
              ].map((action) => (
                <TouchableOpacity
                  key={action.id}
                  onPress={() => {
                    triggerLightHaptic();
                    action.onPress();
                  }}
                  activeOpacity={0.75}
                  style={{ alignItems: 'center', minWidth: 68 }}
                >
                  <View
                    style={{
                      width: 52,
                      height: 52,
                      borderRadius: 18,
                      backgroundColor: action.bgColor,
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: 8,
                      borderWidth: 1,
                      borderColor: action.borderColor,
                    }}
                  >
                    <Ionicons name={action.icon as any} size={22} color={action.color} />
                  </View>
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 12,
                      fontWeight: '700',
                      textAlign: 'center',
                      includeFontPadding: false,
                    }}
                  >
                    {action.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* ── DAO & MANAGEMENT TOOLS (2x2 FEATURE HUB) ── */}
            <View style={{ marginBottom: 24 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingHorizontal: 4 }}>
                <Text
                  style={{
                    color: colors.textMuted,
                    fontSize: 11.5,
                    fontWeight: '800',
                    textTransform: 'uppercase',
                    letterSpacing: 1.2,
                  }}
                >
                  DAO & Management Tools
                </Text>
              </View>

              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {[
                  {
                    id: 'budget',
                    title: 'Budget Tracker',
                    subtitle: 'Limits & allocations',
                    icon: 'pie-chart-outline',
                    color: colors.accentLime,
                    bgColor: colors.anchorDark,
                    route: 'Budget',
                  },
                  {
                    id: 'audit',
                    title: 'Audit Trail',
                    subtitle: 'On-chain proof & logs',
                    icon: 'shield-checkmark-outline',
                    color: '#0b0b0c',
                    bgColor: colors.accentYellow,
                    route: 'Audit',
                  },
                  {
                    id: 'members',
                    title: 'DAO Members',
                    subtitle: 'Soulbound IDs & roles',
                    icon: 'people-outline',
                    color: '#0b0b0c',
                    bgColor: colors.accentPink,
                    route: 'Members',
                  },
                  {
                    id: 'treasury',
                    title: 'Treasury Vault',
                    subtitle: 'Subsidies & balances',
                    icon: 'business-outline',
                    color: '#0b0b0c',
                    bgColor: colors.accentLime,
                    route: 'Treasury',
                  },
                ].map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    onPress={() => {
                      triggerLightHaptic();
                      navigation.navigate(item.route, { orgId: activeOrgId });
                    }}
                    activeOpacity={0.75}
                    style={{
                      width: '48.4%',
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      borderWidth: 1,
                      borderRadius: 24,
                      padding: 16,
                    }}
                  >
                    <View
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 14,
                        backgroundColor: item.bgColor,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: 12,
                      }}
                    >
                      <Ionicons name={item.icon as any} size={20} color={item.color} />
                    </View>
                    <Text
                      style={{
                        color: colors.textPrimary,
                        fontSize: 14,
                        fontWeight: '800',
                        marginBottom: 3,
                        includeFontPadding: false,
                      }}
                      numberOfLines={1}
                    >
                      {item.title}
                    </Text>
                    <Text
                      style={{
                        color: colors.textSecondary,
                        fontSize: 11,
                        includeFontPadding: false,
                      }}
                      numberOfLines={1}
                    >
                      {item.subtitle}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>




            {/* Visual Budget Utilization Chart */}
            {budgets.length > 0 && <BudgetChart budgets={budgets} currency="₱" />}

            {/* Budgets Progress Section */}
            <View className="mb-8">
              <View className="flex-row justify-between items-center mb-4">
                <Text style={{ color: colors.textPrimary }} className="font-bold text-lg">Category Budgets</Text>
              </View>

              {loadingContent && budgets.length === 0 ? (
                <SkeletonBudgetList />
              ) : budgets.length > 0 ? (
                budgets.map((b: any) => {
                  const spent = b.spent ?? b.spentAmount ?? 0;
                  const total = b.allocated ?? b.allocatedAmount ?? b.amount ?? 0;
                  const pct = total > 0 ? Math.min(100, Math.round((spent / total) * 100)) : 0;
                  const isHigh = pct >= 85;

                  return (
                    <View
                      key={b._id || b.name || b.category}
                      style={{ backgroundColor: colors.surface, borderColor: colors.border }}
                      className="p-4 rounded-[20px] border mb-3 shadow-sm"
                    >
                      <View className="flex-row justify-between items-center mb-2">
                        <Text style={{ color: colors.textPrimary }} className="font-bold text-sm">{b.name || b.category}</Text>
                        <Text style={{ color: colors.textSecondary }} className="text-xs font-semibold">
                          ₱{spent.toLocaleString()} / ₱{total.toLocaleString()}
                        </Text>
                      </View>

                      {/* Progress Bar */}
                      <View 
                        style={{ backgroundColor: colors.cardGlass }}
                        className="h-2 rounded-full overflow-hidden mb-2"
                      >
                        <View
                          style={{
                            width: `${pct}%`,
                            backgroundColor: isHigh ? colors.error : colors.primary,
                            height: '100%',
                            borderRadius: 4,
                          }}
                        />
                      </View>

                      <View className="flex-row justify-between items-center">
                        <Text style={{ color: colors.textMuted }} className="text-[10px]">{pct}% utilized</Text>
                        {isHigh && (
                          <Text style={{ color: colors.error }} className="text-[10px] font-bold">
                            Approaching Limit
                          </Text>
                        )}
                      </View>
                    </View>
                  );
                })
              ) : (
                <View 
                  style={{ backgroundColor: colors.surface, borderColor: colors.border }}
                  className="p-4 rounded-[20px] border items-center"
                >
                  <Text style={{ color: colors.textMuted }} className="text-sm">No budget categories defined.</Text>
                </View>
              )}
            </View>

            {/* Recent Activity */}
            <View className="mb-2 mt-2">
              <View className="flex-row justify-between items-end mb-4">
                <Text style={{ color: colors.textPrimary }} className="text-xl font-bold tracking-tight">Recent Activity</Text>
                <TouchableOpacity
                  className="flex-row items-center"
                  onPress={() => navigation.navigate('History', { orgId: activeOrgId })}
                >
                  <Text style={{ color: colors.primary }} className="text-xs font-bold mr-1">View All</Text>
                  <Ionicons name="chevron-forward" size={12} color={colors.primary} />
                </TouchableOpacity>
              </View>

              {loadingContent && recentTransactions.length === 0 ? (
                <SkeletonTransactionList count={3} />
              ) : recentTransactions.length > 0 ? (
                recentTransactions.map((tx: any) => (
                  <TouchableOpacity
                    key={tx._id}
                    onPress={() => navigation.navigate('TransactionDetail', { txId: tx._id })}
                    style={{ backgroundColor: colors.surface, borderColor: colors.border }}
                    className="p-4 rounded-[20px] border mb-3 flex-row items-center justify-between shadow-sm"
                  >
                    <View className="flex-row items-center flex-1">
                      <View 
                        style={{
                          backgroundColor: tx.type === 'expense' ? colors.errorBg : colors.successBg,
                          borderColor: tx.type === 'expense' ? colors.errorBorder : colors.successBorder,
                        }}
                        className="w-11 h-11 rounded-2xl items-center justify-center mr-3 border"
                      >
                        <Ionicons
                          name={tx.type === 'expense' ? 'arrow-up-outline' : 'arrow-down-outline'}
                          size={18}
                          color={tx.type === 'expense' ? colors.error : colors.success}
                        />
                      </View>
                      <View className="flex-1 pr-2">
                        <Text style={{ color: colors.textPrimary }} className="font-bold text-sm mb-0.5" numberOfLines={1}>
                          {tx.description}
                        </Text>
                        <Text style={{ color: colors.textMuted }} className="text-[10px]">
                          {new Date(tx.createdAt).toLocaleDateString()}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={{ color: tx.type === 'expense' ? colors.textPrimary : colors.success }}
                      className="font-bold text-sm"
                    >
                      {tx.type === 'expense' ? '-' : '+'}₱{tx.amount?.toLocaleString() || '0'}
                    </Text>
                  </TouchableOpacity>
                ))
              ) : (
                <View 
                  style={{ backgroundColor: colors.surface, borderColor: colors.border }}
                  className="p-4 rounded-[20px] border items-center"
                >
                  <Text style={{ color: colors.textMuted }} className="text-sm">No recent activity.</Text>
                </View>
              )}
            </View>
          </Animated.View>
        ) : (

          <View 
            style={{ backgroundColor: colors.surface, borderColor: colors.border }}
            className="p-6 rounded-3xl border items-center justify-center mt-10 shadow-sm"
          >
            <Ionicons name="business" size={40} color={colors.textMuted} className="mb-4" />
            <Text style={{ color: colors.textPrimary }} className="text-center font-bold text-lg">No Organization Found</Text>
            <Text style={{ color: colors.textSecondary }} className="text-center text-sm mt-2">
              Ask your founder to invite you via email, or create one on the desktop portal.
            </Text>
          </View>
        )}

        <View className="h-10" />
      </ScrollView>

      {/* Organization Switcher Bottom Sheet */}
      <OrgBottomSheet
        visible={showOrgSheet}
        onClose={() => setShowOrgSheet(false)}
        organizations={organizations}
        activeOrgId={activeOrgId}
        onSelectOrg={(orgId) => setActiveOrgId(orgId)}
      />
    </View>
  );
}
