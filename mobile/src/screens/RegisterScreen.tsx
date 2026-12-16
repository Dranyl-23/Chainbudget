/**
 * RegisterScreen.tsx
 *
 * New user onboarding.
 *
 * Steps:
 *  1. User enters their name (and optionally email)
 *  2. Wallet is generated automatically in the background
 *  3. Public key + address registered with the backend
 *  4. User is redirected to the RecoveryPhrase backup screen
 *  5. After backup, session begins
 */

import React, { useEffect, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ActivityIndicator,
  Alert, ScrollView, StyleSheet, KeyboardAvoidingView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { generateAndStoreWallet } from '../lib/wallet';
import { registerWallet } from '../lib/auth';
import { clearAll, hasWallet } from '../lib/secureStorage';
import { useTheme } from '../context/ThemeContext';
import {
  getPendingInviteToken,
  clearPendingInviteToken,
  subscribeInviteToken,
} from '../lib/inviteToken';

type Step = 'form' | 'generating' | 'done';

export default function RegisterScreen({ navigation }: any) {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [agreePrivacy, setAgreePrivacy] = useState(false);
  const [step, setStep] = useState<Step>('form');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inviteToken, setInviteToken] = useState<string | null>(getPendingInviteToken());

  useEffect(() => subscribeInviteToken(() => setInviteToken(getPendingInviteToken())), []);

  const handleRegister = async () => {
    if (isSubmitting) return;
    const name = displayName.trim();
    if (!name) {
      Alert.alert('Name Required', 'Please enter your full name to continue.');
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email.trim() || !emailRegex.test(email.trim())) {
      Alert.alert('Email Required', 'Please enter a valid email address to continue.');
      return;
    }
    if (!agreePrivacy) {
      Alert.alert('Privacy Consent Required', 'Please read and accept the Data Privacy Notice to proceed.');
      return;
    }

    setIsSubmitting(true);
    setStep('generating');

    const hadExistingWallet = await hasWallet().catch(() => false);
    let storedNewWallet = false;

    try {
      // 1. Generate wallet on-device (BIP-39/44) and persist to SecureStore
      const { address, publicKey, registrationTimestamp, registrationSignature } =
        await generateAndStoreWallet();
      storedNewWallet = true;

      // 2. Register public key + address + proof signature with backend (private key NEVER sent)
      await registerWallet({
        walletAddress: address,
        publicKey,
        displayName: name,
        email: email.trim(),
        inviteToken: inviteToken ?? undefined,
        registrationTimestamp,
        signature: registrationSignature,
      });
      clearPendingInviteToken();

      // 3. Navigate to recovery phrase backup before logging in
      navigation.replace('RecoveryPhrase', { walletAddress: address, autoLogin: true });

    } catch (err: any) {
      // Roll back newly generated unregistered wallet so the user isn't left with an orphan local wallet
      if (storedNewWallet && !hadExistingWallet) {
        await clearAll().catch(() => {});
      }
      setIsSubmitting(false);
      setStep('form');
      Alert.alert('Registration Failed', err.response?.data?.error || err.message || 'Something went wrong.');
    }
  };


  if (step === 'generating') {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <View
          style={[
            styles.generatingCard,
            { backgroundColor: colors.anchorDark, padding: 28, borderRadius: 28, width: '100%', maxWidth: 320 },
          ]}
        >
          <ActivityIndicator size="large" color={colors.accentLime} />
          <Text style={[styles.generatingTitle, { color: '#ffffff' }]}>Creating your secure wallet…</Text>
          <Text style={[styles.generatingSubtitle, { color: 'rgba(255,255,255,0.7)' }]}>
            Generating encryption keys on your device.{'\n'}This only takes a moment.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, backgroundColor: colors.background }}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: Math.max(insets.top, 16) + 16, paddingBottom: Math.max(insets.bottom, 20) + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={[styles.iconWrap, { backgroundColor: colors.anchorDark }]}>
            <Ionicons name="person-add" size={28} color={colors.accentLime} />
          </View>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Create Account</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            A secure non-custodial wallet will be created locally on your device.
          </Text>
        </View>

        {inviteToken && (
          <View
            style={[
              styles.infoBanner,
              { backgroundColor: colors.infoBg, borderColor: colors.infoBorder },
            ]}
          >
            <Ionicons name="mail-open" size={16} color={colors.info} />
            <Text style={[styles.infoText, { color: colors.textPrimary }]}>
              You were invited to ChainBudget. Use the same email address the invitation was sent to.
            </Text>
          </View>
        )}

        {/* Security Anchor Banner */}
        <View
          style={[
            styles.infoBanner,
            { backgroundColor: colors.anchorDark, borderColor: 'rgba(158, 252, 101, 0.2)' },
          ]}
        >
          <Ionicons name="shield-checkmark" size={16} color={colors.accentLime} />
          <Text style={[styles.infoText, { color: 'rgba(255,255,255,0.85)' }]}>
            Your private key is generated locally and stored securely on this device. It is never shared with anyone.
          </Text>
        </View>

        {/* Form Card */}
        <View
          style={[
            styles.form,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 24,
              padding: 18,
            },
          ]}
        >
          <View style={styles.fieldGroup}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>Full Name *</Text>
            <TextInput
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="Juan dela Cruz"
              placeholderTextColor={colors.inputPlaceholder}
              style={[
                styles.input,
                {
                  backgroundColor: colors.inputBackground,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
              autoCapitalize="words"
              returnKeyType="next"
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>Email Address *</Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="juan@example.com"
              placeholderTextColor={colors.inputPlaceholder}
              style={[
                styles.input,
                {
                  backgroundColor: colors.inputBackground,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
              autoCapitalize="none"
              keyboardType="email-address"
              returnKeyType="done"
            />
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              Used to link your account if your organization invited you by email.
            </Text>
          </View>

          {/* RA 10173 Data Privacy Act Consent Checkbox */}
          <TouchableOpacity
            style={styles.consentRow}
            onPress={() => setAgreePrivacy(!agreePrivacy)}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.checkbox,
                {
                  borderColor: agreePrivacy ? colors.primary : colors.borderStrong,
                  backgroundColor: agreePrivacy ? colors.primary : 'transparent',
                },
              ]}
            >
              {agreePrivacy && <Ionicons name="checkmark" size={14} color={colors.textInverse} />}
            </View>
            <Text style={[styles.consentText, { color: colors.textSecondary }]}>
              I acknowledge the{' '}
              <Text
                style={[styles.consentLink, { color: colors.textPrimary }]}
                onPress={() => navigation.navigate('DataPrivacy')}
              >
                Data Privacy Notice
              </Text>{' '}
              and understand my private keys are stored non-custodially on this device.
            </Text>
          </TouchableOpacity>
        </View>

        {/* Create button */}
        <TouchableOpacity
          style={[
            styles.createBtn,
            { backgroundColor: isDark ? colors.accentLime : colors.anchorDark },
            (isSubmitting || !displayName.trim() || !email.trim() || !agreePrivacy) && styles.createBtnDisabled,
          ]}
          onPress={handleRegister}
          disabled={isSubmitting || !displayName.trim() || !email.trim() || !agreePrivacy}
          activeOpacity={0.85}
        >
          <Ionicons name="cube" size={20} color={isDark ? '#0b0b0c' : colors.accentLime} />
          <Text style={[styles.createBtnText, { color: isDark ? '#0b0b0c' : colors.accentLime }]}>
            {isSubmitting ? 'Creating Account...' : 'Create My Account'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={[styles.backBtnText, { color: colors.textSecondary }]}>← Back to login</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, paddingHorizontal: 24 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  header: { alignItems: 'center', marginBottom: 24 },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: { fontSize: 26, fontWeight: '900', letterSpacing: -0.5, marginBottom: 8, textAlign: 'center' },
  subtitle: { fontSize: 14, textAlign: 'center', lineHeight: 21 },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 18,
    padding: 14,
    marginBottom: 18,
  },
  infoText: { flex: 1, fontSize: 12.5, lineHeight: 19 },
  form: { gap: 18, marginBottom: 24 },
  fieldGroup: { gap: 6 },
  label: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.8 },
  input: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 13,
    fontSize: 15,
  },
  hint: { fontSize: 11.5, marginTop: 2 },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 16,
    borderRadius: 999,
    marginBottom: 14,
  },
  createBtnDisabled: { opacity: 0.4 },
  createBtnText: { fontWeight: '800', fontSize: 16 },
  backBtn: { alignItems: 'center', paddingVertical: 8 },
  backBtnText: { fontSize: 14, fontWeight: '600' },
  generatingCard: { alignItems: 'center', gap: 14 },
  generatingTitle: { fontSize: 18, fontWeight: '800', textAlign: 'center' },
  generatingSubtitle: { fontSize: 13.5, textAlign: 'center', lineHeight: 21 },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 4 },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  consentText: { flex: 1, fontSize: 12, lineHeight: 18 },
  consentLink: { fontWeight: '800', textDecorationLine: 'underline' },
});

