/**
 * RestoreWalletScreen.tsx
 *
 * Account recovery via 12-word BIP-39 mnemonic.
 *
 * The user enters their recovery phrase → wallet is re-derived locally →
 * challenge-response login confirms the wallet exists on the backend.
 */

import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ActivityIndicator,
  Alert, ScrollView, StyleSheet, KeyboardAvoidingView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ethers } from 'ethers';
import { restoreWalletFromPhrase, validateMnemonic } from '../lib/wallet';
import { getWalletAddress, hasWallet } from '../lib/secureStorage';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

export default function RestoreWalletScreen({ navigation }: any) {
  const { login } = useAuth();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [phrase, setPhrase] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const wordCount = phrase.trim() ? phrase.trim().split(/\s+/).length : 0;
  const isValid = wordCount === 12 && validateMnemonic(phrase);

  const performRestore = async (overwriteExisting: boolean) => {
    setIsLoading(true);
    try {
      // C-18: Derive address in memory and verify registration BEFORE overwriting SecureStore keys
      const derived = ethers.HDNodeWallet.fromPhrase(phrase.trim(), undefined, "m/44'/60'/0'/0/0");
      const derivedAddress = ethers.getAddress(derived.address);
      await api.get(`/auth/nonce/${encodeURIComponent(derivedAddress)}`);

      // Account exists on backend — now persist keys to SecureStore and complete login
      const { address } = await restoreWalletFromPhrase(phrase, { overwriteExisting });
      await login(address);
      // Success — AuthContext will update user and App.tsx will render the main navigator
    } catch (err: any) {
      const serverMsg = String(err?.response?.data?.error || '');
      const status = err?.response?.status;
      const msg = serverMsg || err?.message || 'Restore failed. Please check your recovery phrase.';
      if (status === 404 || msg.toLowerCase().includes('not registered')) {
        Alert.alert(
          'Wallet Not Found',
          'This recovery phrase is not linked to any ChainBudget account. Your existing device keys were left untouched.',
        );
      } else if (msg.includes('Invalid recovery phrase')) {
        Alert.alert('Invalid Phrase', msg);
      } else {
        Alert.alert('Restore Failed', msg);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleRestore = async () => {
    if (!isValid) {
      Alert.alert('Invalid Phrase', 'Please enter a valid 12-word recovery phrase.');
      return;
    }

    // M-23: Confirm explicitly before overwriting an existing on-device wallet
    const walletAlreadyPresent = await hasWallet();
    if (walletAlreadyPresent) {
      const existingAddr = await getWalletAddress();
      Alert.alert(
        'Overwrite Existing Wallet?',
        `This device already holds a wallet${existingAddr ? ` (${existingAddr.slice(0, 6)}...${existingAddr.slice(-4)})` : ''}. Restoring a different recovery phrase will permanently replace the existing keys on this device.\n\nIf you have not backed up your current 12-word recovery phrase, cancel and export it in Profile → Security Keys first.`,
        [
          { text: 'Cancel / Back Up First', style: 'cancel' },
          {
            text: 'Overwrite Wallet',
            style: 'destructive',
            onPress: () => {
              void performRestore(true);
            },
          },
        ]
      );
      return;
    }

    await performRestore(false);
  };

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={0}
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: Math.max(insets.top, 16) + 20, paddingBottom: Math.max(insets.bottom, 20) + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={[styles.iconWrap, { backgroundColor: colors.anchorDark }]}>
            <Ionicons name="key-outline" size={28} color={colors.accentLime} />
          </View>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Restore Account</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Enter your 12-word recovery phrase to restore access to your account on this device.
          </Text>
        </View>

        {/* Phrase input card */}
        <View
          style={[
            styles.inputGroup,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 24,
              padding: 18,
            },
          ]}
        >
          <Text style={[styles.label, { color: colors.textSecondary }]}>Recovery Phrase</Text>
          <TextInput
            value={phrase}
            onChangeText={setPhrase}
            placeholder="word1 word2 word3 … word12"
            placeholderTextColor={colors.inputPlaceholder}
            style={[
              styles.phraseInput,
              {
                backgroundColor: colors.inputBackground,
                borderColor: colors.inputBorder,
                color: colors.textPrimary,
              },
            ]}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            textAlignVertical="top"
          />

          {/* Word count indicator */}
          <View style={styles.wordCountRow}>
            <Text
              style={[
                styles.wordCount,
                { color: wordCount === 12 ? colors.success : colors.textMuted },
              ]}
            >
              {wordCount}/12 words
            </Text>
            {isValid && <Ionicons name="checkmark-circle" size={16} color={colors.success} />}
          </View>
        </View>

        {/* Restore button */}
        <TouchableOpacity
          style={[
            styles.restoreBtn,
            { backgroundColor: isDark ? colors.accentLime : colors.anchorDark },
            (!isValid || isLoading) && styles.restoreBtnDisabled,
          ]}
          onPress={handleRestore}
          disabled={!isValid || isLoading}
          activeOpacity={0.85}
        >
          {isLoading ? (
            <ActivityIndicator color={isDark ? '#0b0b0c' : colors.accentLime} />
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons
                name="lock-open-outline"
                size={20}
                color={isDark ? '#0b0b0c' : colors.accentLime}
                style={{ marginRight: 8 }}
              />
              <Text style={[styles.restoreBtnText, { color: isDark ? '#0b0b0c' : colors.accentLime }]}>
                Restore Account
              </Text>
            </View>
          )}
        </TouchableOpacity>

        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={[styles.backBtnText, { color: colors.textSecondary }]}>← Back</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, paddingHorizontal: 24 },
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
  inputGroup: { marginBottom: 24 },
  label: {
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  phraseInput: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    fontSize: 15,
    fontFamily: 'monospace',
    minHeight: 120,
  },
  wordCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  wordCount: { fontSize: 13, fontWeight: '700' },
  restoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 16,
    borderRadius: 999,
    marginBottom: 14,
  },
  restoreBtnDisabled: { opacity: 0.4 },
  restoreBtnText: { fontWeight: '800', fontSize: 16 },
  backBtn: { alignItems: 'center', paddingVertical: 8 },
  backBtnText: { fontSize: 14, fontWeight: '600' },
});
