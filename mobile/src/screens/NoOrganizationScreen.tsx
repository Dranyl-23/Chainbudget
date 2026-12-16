/**
 * NoOrganizationScreen.tsx
 * Shown when a user is authenticated but has no active organization memberships yet.
 * Includes:
 * 1. Active Verification Applications (real-time status tracker & resume button)
 * 2. Multi-step Organization Registration Launcher
 * 3. Share Identifier (email or wallet address) for organization invitations
 * 4. Check for membership pull-to-refresh
 */

import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useNavigation } from '@react-navigation/native';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { useSocket } from '../context/SocketContext';
import { triggerSuccessHaptic, triggerLightHaptic } from '../lib/biometrics';

interface MyOrgApplication {
  id: string;
  type: string;
  displayName: string;
  status: string;
  currentStep: string;
  applicantMessage?: string;
  updatedAt?: string;
}

const getStatusBadge = (status: string, isDark: boolean) => {
  switch (status) {
    case 'draft':
      return {
        label: 'Draft Incomplete',
        color: isDark ? '#fde589' : '#0b0b0c',
        bg: isDark ? 'rgba(253, 229, 137, 0.16)' : '#fde589',
      };
    case 'submitted':
      return {
        label: 'Submitted · Queue',
        color: isDark ? '#ffbcfc' : '#0b0b0c',
        bg: isDark ? 'rgba(255, 188, 252, 0.16)' : '#ffbcfc',
      };
    case 'under_review':
      return {
        label: 'Under Review',
        color: isDark ? '#ffbcfc' : '#0b0b0c',
        bg: isDark ? 'rgba(255, 188, 252, 0.16)' : '#ffbcfc',
      };
    case 'needs_info':
      return {
        label: 'Action Required',
        color: isDark ? '#fde589' : '#0b0b0c',
        bg: isDark ? 'rgba(253, 229, 137, 0.18)' : '#fde589',
      };
    case 'approved':
      return {
        label: 'Verified & Approved',
        color: '#9efc65',
        bg: '#122020',
      };
    case 'rejected':
      return {
        label: 'Rejected',
        color: isDark ? '#f87171' : '#dc2626',
        bg: isDark ? 'rgba(248, 113, 113, 0.14)' : 'rgba(220, 38, 38, 0.10)',
      };
    case 'revoked':
      return {
        label: 'Revoked',
        color: isDark ? '#f87171' : '#dc2626',
        bg: isDark ? 'rgba(248, 113, 113, 0.14)' : 'rgba(220, 38, 38, 0.10)',
      };
    default:
      return {
        label: status,
        color: isDark ? '#ffffff' : '#0b0b0c',
        bg: isDark ? 'rgba(255, 255, 255, 0.10)' : '#f0f0f0',
      };
  }
};

export default function NoOrganizationScreen() {
  const navigation = useNavigation<any>();
  const { user, logout, refreshUser } = useAuth();
  const { colors, isDark } = useTheme();
  const { showToast } = useToast();
  const { on: onSocketEvent } = useSocket();

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [applications, setApplications] = useState<MyOrgApplication[]>([]);
  const [loadingApps, setLoadingApps] = useState(true);

  const identifier = user?.email || user?.walletAddress || '';
  const identifierLabel = user?.email ? 'Email' : 'Wallet Address';

  const loadMyApplications = useCallback(async () => {
    try {
      const res = await api.get('/org-applications/mine');
      setApplications(res.data?.applications || []);
    } catch {
      // Non-critical background fetch failure
    } finally {
      setLoadingApps(false);
    }
  }, []);

  useEffect(() => {
    loadMyApplications();
  }, [loadMyApplications]);

  // Listen to live verification status updates
  useEffect(() => {
    const unsub = onSocketEvent('org_verification_updated', async (payload: any) => {
      showToast('Organization verification update received!', 'info');
      await loadMyApplications();
      if (payload?.status === 'approved') {
        await refreshUser();
      }
    });
    return unsub;
  }, [loadMyApplications, onSocketEvent, refreshUser, showToast]);

  const copyIdentifier = async () => {
    await Clipboard.setStringAsync(identifier);
    await triggerSuccessHaptic();
    setIsCopied(true);
    showToast(`${identifierLabel} copied to clipboard!`, 'info');
    setTimeout(() => setIsCopied(false), 2500);
  };

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await triggerLightHaptic();
    try {
      await Promise.all([refreshUser(), loadMyApplications()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [refreshUser, loadMyApplications]);

  const handleLogout = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: logout },
    ]);
  };

  return (
    <View style={{ backgroundColor: colors.background, flex: 1 }}>
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: 'center',
          paddingTop: 60,
          paddingBottom: 48,
          paddingHorizontal: 24,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {/* Overtake Anchor Hero Card */}
        <View
          style={{
            width: '100%',
            backgroundColor: colors.anchorDark,
            borderRadius: 28,
            padding: 24,
            alignItems: 'center',
            marginBottom: 22,
            borderWidth: 1,
            borderColor: 'rgba(158, 252, 101, 0.2)',
          }}
        >
          <View
            style={{
              width: 68,
              height: 68,
              borderRadius: 24,
              backgroundColor: 'rgba(158, 252, 101, 0.14)',
              borderColor: 'rgba(158, 252, 101, 0.3)',
              borderWidth: 1,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 16,
            }}
          >
            <Ionicons name="shield-checkmark-outline" size={34} color={colors.accentLime} />
          </View>

          <Text style={{ color: '#ffffff', fontSize: 22, fontWeight: '900', textAlign: 'center', marginBottom: 6 }}>
            No Organization Yet
          </Text>
          <Text style={{ color: '#b7bcbc', fontSize: 13.5, textAlign: 'center', lineHeight: 20 }}>
            Register your organization through the 3-pillar verification process or get invited by an administrator.
          </Text>
        </View>

        {/* ── Active Verification Applications Section ── */}
        {applications.length > 0 && (
          <View style={{ width: '100%', marginBottom: 24 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <Text style={{ color: colors.textPrimary, fontSize: 13, fontWeight: '800' }}>
                Your Applications ({applications.length})
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 11 }}>Tap to inspect</Text>
            </View>

            <View style={{ gap: 10 }}>
              {applications.map((app) => {
                const cfg = getStatusBadge(app.status, isDark);
                return (
                  <TouchableOpacity
                    key={app.id}
                    onPress={() => {
                      triggerLightHaptic();
                      navigation.navigate('CreateOrganization', { applicationId: app.id });
                    }}
                    style={{
                      backgroundColor: colors.card,
                      borderColor: app.status === 'needs_info' ? colors.warning : colors.border,
                      borderWidth: 1,
                      borderRadius: 22,
                      padding: 16,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                      <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: '800', flex: 1 }} numberOfLines={1}>
                        {app.displayName || 'Untitled Draft'}
                      </Text>
                      <View style={{ backgroundColor: cfg.bg, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
                        <Text style={{ color: cfg.color, fontSize: 10, fontWeight: '800' }}>{cfg.label}</Text>
                      </View>
                    </View>

                    {app.applicantMessage ? (
                      <Text style={{ color: colors.warning, fontSize: 11.5, marginBottom: 8 }} numberOfLines={2}>
                        Reviewer note: {app.applicantMessage}
                      </Text>
                    ) : (
                      <Text style={{ color: colors.textSecondary, fontSize: 11.5, marginBottom: 8 }}>
                        Category: {app.type ? app.type.replace('_', ' ') : 'Organization'}
                      </Text>
                    )}

                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, borderTopColor: colors.border, borderTopWidth: 1 }}>
                      <Text style={{ color: colors.textMuted, fontSize: 10.5 }}>
                        Updated: {app.updatedAt ? new Date(app.updatedAt).toLocaleDateString() : 'Recently'}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                        <Text style={{ color: colors.textPrimary, fontSize: 11.5, fontWeight: '700' }}>
                          {app.status === 'needs_info' ? 'Update Documents' : 'View Status'}
                        </Text>
                        <Ionicons name="chevron-forward" size={14} color={colors.textPrimary} />
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        {/* ── Action: Create New Organization ── */}
        <TouchableOpacity
          onPress={() => {
            triggerLightHaptic();
            navigation.navigate('CreateOrganization');
          }}
          style={{
            width: '100%',
            marginBottom: 22,
            borderRadius: 999,
            backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
            paddingVertical: 16,
            paddingHorizontal: 24,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
          }}
          activeOpacity={0.85}
        >
          <Ionicons name="shield-outline" size={20} color={isDark ? '#0b0b0c' : colors.accentLime} />
          <Text
            style={{
              color: isDark ? '#0b0b0c' : colors.accentLime,
              fontWeight: '800',
              fontSize: 15,
              textAlign: 'center',
              includeFontPadding: false,
            }}
          >
            Start Verified Org Registration
          </Text>
        </TouchableOpacity>

        {/* Divider */}
        <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%', marginBottom: 20 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
          <Text
            style={{
              color: colors.textMuted,
              marginHorizontal: 14,
              fontSize: 11,
              fontWeight: '800',
              letterSpacing: 0.8,
              textTransform: 'uppercase',
            }}
          >
            OR JOIN EXISTING
          </Text>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        </View>

        {/* Step 1 — share identifier */}
        <View
          style={{ backgroundColor: colors.surface, borderColor: colors.border }}
          className="w-full border rounded-3xl p-5 mb-4"
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 }}>
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: colors.anchorDark,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.accentLime, fontWeight: '900', fontSize: 13, includeFontPadding: false }}>1</Text>
            </View>
            <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 16 }}>
              Share your {identifierLabel}
            </Text>
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 12.5, lineHeight: 18, marginBottom: 14 }}>
            Give this to your organization admin so they can add you:
          </Text>
          <TouchableOpacity
            onPress={copyIdentifier}
            activeOpacity={0.75}
            style={{
              backgroundColor: colors.inputBackground,
              borderColor: colors.inputBorder,
              borderWidth: 1,
              borderRadius: 999,
              paddingVertical: 13,
              paddingHorizontal: 16,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text
              style={{
                color: colors.textPrimary,
                flex: 1,
                fontFamily: 'monospace',
                fontSize: 12,
                fontWeight: '700',
                marginRight: 8,
              }}
              numberOfLines={1}
            >
              {identifier}
            </Text>
            <Ionicons
              name={isCopied ? 'checkmark-circle' : 'copy-outline'}
              size={18}
              color={isCopied ? colors.success : colors.textPrimary}
            />
          </TouchableOpacity>
          {isCopied && (
            <Text style={{ color: colors.success, fontSize: 12, marginTop: 8, textAlign: 'center', fontWeight: '700' }}>
              ✓ Copied to clipboard!
            </Text>
          )}
        </View>

        {/* Step 2 — wait */}
        <View
          style={{ backgroundColor: colors.surface, borderColor: colors.border }}
          className="w-full border rounded-3xl p-5 mb-4"
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 }}>
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: colors.anchorDark,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.accentLime, fontWeight: '900', fontSize: 13, includeFontPadding: false }}>2</Text>
            </View>
            <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 16 }}>
              Wait for your invite
            </Text>
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 12.5, lineHeight: 18, marginBottom: 14 }}>
            Once the admin adds you, pull down to refresh and your organization dashboard will appear automatically.
          </Text>

          <TouchableOpacity
            style={{
              backgroundColor: colors.card,
              borderColor: colors.borderStrong,
              borderWidth: 1,
              borderRadius: 999,
              paddingVertical: 13,
              paddingHorizontal: 18,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
            onPress={handleRefresh}
            activeOpacity={0.75}
          >
            {isRefreshing ? (
              <ActivityIndicator color={colors.textPrimary} size="small" />
            ) : (
              <>
                <Ionicons name="refresh-outline" size={18} color={colors.textPrimary} />
                <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 13.5 }}>Check for Membership</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* Sign Out Button */}
        <TouchableOpacity
          onPress={handleLogout}
          style={{ marginTop: 8, paddingVertical: 12, paddingHorizontal: 20 }}
          activeOpacity={0.7}
        >
          <Text style={{ color: colors.error, fontSize: 13, fontWeight: '700' }}>Sign Out</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}
