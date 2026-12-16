/**
 * LoginScreen.tsx
 *
 * Entry screen shown when there is no active session.
 * Branches based on whether a wallet already exists on this device:
 *
 *   hasLocalWallet = true  →  "Welcome back" → Sign In button
 *   hasLocalWallet = false →  "Get started"  → Create Account + Restore options
 */

import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, ActivityIndicator, Alert, StyleSheet, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { getStoredWalletAddress } from '../lib/wallet';
import { clearAll } from '../lib/secureStorage';
import { triggerLightHaptic } from '../lib/biometrics';

export default function LoginScreen({ navigation }: any) {
  const { login, hasLocalWallet, resetWalletState } = useAuth();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [isLoading, setIsLoading] = useState(false);

  const handleSignIn = async () => {
    setIsLoading(true);
    try {
      const walletAddress = await getStoredWalletAddress();
      if (!walletAddress) {
        Alert.alert('Wallet Not Found', 'No wallet was found on this device. Please create or restore an account.');
        return;
      }
      await login(walletAddress);
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Sign in failed. Please try again.';

      if (msg.includes('cancel') || msg.includes('Cancel')) {
        Alert.alert('Authentication Cancelled', 'Please authenticate to sign in.');
      } else if (err?.response?.status === 404) {
        Alert.alert(
          'Account Not Found',
          'Your local wallet is not registered on the server. This usually happens if the backend database was reset.\n\nWould you like to clear your local wallet to register again?',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Clear Wallet',
              style: 'destructive',
              onPress: async () => {
                try {
                  await clearAll();
                  resetWalletState();
                } catch (e) {
                  console.error('Failed to clear wallet storage:', e);
                }
              },
            },
          ]
        );
      } else {
        Alert.alert('Sign In Failed', msg);
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <KeyboardAwareScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingHorizontal: 24,
        paddingTop: Math.max(insets.top, 14) + 8,
        paddingBottom: Math.max(insets.bottom, 20) + 16,
        justifyContent: 'space-between',
      }}
      keyboardShouldPersistTaps="handled"
      enableOnAndroid={true}
      extraScrollHeight={20}
      showsVerticalScrollIndicator={false}
    >
      {/* Top Bar */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' }}>
        <TouchableOpacity
          onPress={() => {
            triggerLightHaptic();
            navigation.goBack();
          }}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="chevron-back" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      {/* Center Hero & Actions */}
      <View style={{ width: '100%', alignItems: 'center', marginVertical: 20 }}>
        {/* Overtake Forest Emblem Anchor */}
        <View
          style={{
            width: 148,
            height: 148,
            borderRadius: 36,
            backgroundColor: colors.anchorDark,
            borderWidth: 1,
            borderColor: 'rgba(158, 252, 101, 0.2)',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 22,
          }}
        >
          <Image
            source={require('../../assets/3D-Chainbudget.png')}
            style={{ width: 120, height: 120 }}
            resizeMode="contain"
          />
        </View>

        <Text style={[styles.appName, { color: colors.textPrimary }]}>
          Chain<Text style={{ color: isDark ? colors.accentLime : '#15803d' }}>Budget</Text>
        </Text>

        {hasLocalWallet ? (
          <>
            <Text style={[styles.welcomeText, { color: colors.textPrimary }]}>Welcome back</Text>
            <Text style={[styles.tagline, { color: colors.textSecondary }]}>
              Secure, non-custodial access built for{'\n'}transparent governance.
            </Text>
          </>
        ) : (
          <>
            <Text style={[styles.welcomeText, { color: colors.textPrimary }]}>Get started</Text>
            <Text style={[styles.tagline, { color: colors.textSecondary }]}>
              Transparent on-chain budgets for{'\n'}your organization.
            </Text>
          </>
        )}

        {/* Actions Card */}
        <View
          style={{
            width: '100%',
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 26,
            padding: 18,
            marginTop: 28,
          }}
        >
          {hasLocalWallet ? (
            <>
              <TouchableOpacity
                onPress={handleSignIn}
                disabled={isLoading}
                activeOpacity={0.85}
                style={[
                  styles.primaryBtn,
                  { backgroundColor: isDark ? colors.accentLime : colors.anchorDark },
                ]}
              >
                {isLoading ? (
                  <ActivityIndicator color={isDark ? '#0b0b0c' : colors.accentLime} />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons
                      name="finger-print"
                      size={20}
                      color={isDark ? '#0b0b0c' : colors.accentLime}
                      style={{ marginRight: 8 }}
                    />
                    <Text
                      style={[
                        styles.primaryBtnText,
                        { color: isDark ? '#0b0b0c' : colors.accentLime },
                      ]}
                    >
                      Sign In
                    </Text>
                  </View>
                )}
              </TouchableOpacity>

              <View style={styles.dividerWrap}>
                <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
                <Text style={[styles.dividerText, { color: colors.textMuted }]}>OR</Text>
                <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
              </View>

              <TouchableOpacity
                style={[
                  styles.secondaryBtn,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
                onPress={() => navigation.navigate('RestoreWallet')}
                activeOpacity={0.75}
              >
                <Ionicons
                  name="person-outline"
                  size={18}
                  color={colors.textPrimary}
                  style={{ marginRight: 6 }}
                />
                <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                  Use a different account
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity
                onPress={() => navigation.navigate('Register')}
                activeOpacity={0.85}
                style={[
                  styles.primaryBtn,
                  { backgroundColor: isDark ? colors.accentLime : colors.anchorDark },
                ]}
              >
                <Ionicons
                  name="add-circle-outline"
                  size={20}
                  color={isDark ? '#0b0b0c' : colors.accentLime}
                />
                <Text
                  style={[
                    styles.primaryBtnText,
                    { color: isDark ? '#0b0b0c' : colors.accentLime },
                  ]}
                >
                  Create Account
                </Text>
              </TouchableOpacity>

              <View style={styles.dividerWrap}>
                <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
                <Text style={[styles.dividerText, { color: colors.textMuted }]}>OR</Text>
                <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
              </View>

              <TouchableOpacity
                style={[
                  styles.secondaryBtn,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
                onPress={() => navigation.navigate('RestoreWallet')}
                activeOpacity={0.75}
              >
                <Ionicons
                  name="key-outline"
                  size={17}
                  color={colors.textPrimary}
                  style={{ marginRight: 6 }}
                />
                <Text style={[styles.secondaryBtnText, { color: colors.textPrimary, fontWeight: '700' }]}>
                  Log In with Recovery Phrase
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {/* Non-Custodial Footer */}
      <View style={styles.footerWrap}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 14,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            marginBottom: 8,
          }}
        >
          <Ionicons name="lock-closed-outline" size={14} color={colors.success} />
          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textPrimary }}>
            Non-Custodial Hardware Enclave
          </Text>
        </View>
        <Text style={[styles.footer, { color: colors.textMuted }]}>
          Your private key never leaves your device.{'\n'}You&apos;re always in control.
        </Text>
      </View>
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  appName: { fontSize: 34, fontWeight: '900', letterSpacing: -0.8, marginBottom: 6 },
  welcomeText: { fontSize: 18, fontWeight: '700', marginBottom: 6 },
  tagline: { fontSize: 13.5, textAlign: 'center', lineHeight: 20 },
  primaryBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 16,
    borderRadius: 999,
  },
  primaryBtnText: { fontWeight: '800', fontSize: 16 },
  dividerWrap: { flexDirection: 'row', alignItems: 'center', marginVertical: 16, paddingHorizontal: 8 },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { fontSize: 11, fontWeight: '700', marginHorizontal: 14 },
  secondaryBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryBtnText: { fontWeight: '600', fontSize: 14.5 },
  footerWrap: { alignItems: 'center' },
  footer: { fontSize: 12, textAlign: 'center', lineHeight: 18 },
});
