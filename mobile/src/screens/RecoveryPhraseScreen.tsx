/**
 * RecoveryPhraseScreen.tsx
 *
 * Displays the 12-word BIP-39 recovery phrase after account creation.
 * Reads the mnemonic from SecureStore (biometric-gated).
 *
 * Security Features:
 * - Hardware screenshot prevention (ScreenCapture.preventScreenCaptureAsync)
 * - 60-second automated clipboard memory wipe
 * - AppState background veil / privacy blur preventing OS switcher leaks
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, TouchableOpacity, Alert, ScrollView,
  ActivityIndicator, StyleSheet, AppState, AppStateStatus,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as ScreenCapture from 'expo-screen-capture';
import { getMnemonic } from '../lib/secureStorage';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import api from '../lib/api';
import ScaleButton from '../components/ScaleButton';

type Props = {
  route?: { params?: { walletAddress?: string; autoLogin?: boolean } };
  navigation?: any;
};

export default function RecoveryPhraseScreen({ route, navigation }: Props) {
  const walletAddress = route?.params?.walletAddress;
  const autoLogin = route?.params?.autoLogin;
  const { login } = useAuth();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();

  const [words, setWords] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCopied, setIsCopied] = useState(false);
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [clearTimerSeconds, setClearTimerSeconds] = useState<number | null>(null);
  const [isBackgroundShieldActive, setIsBackgroundShieldActive] = useState(false);

  const clipboardTimeoutRef = useRef<any>(null);
  const countdownIntervalRef = useRef<any>(null);

  useEffect(() => {
    // 1. Prevent hardware screenshots
    ScreenCapture.preventScreenCaptureAsync();
    loadPhrase();

    // 2. Listen to AppState to shield sensitive view during OS multitasking / background
    const appStateSub = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (nextAppState === 'inactive' || nextAppState === 'background') {
        setIsBackgroundShieldActive(true);
      } else if (nextAppState === 'active') {
        setIsBackgroundShieldActive(false);
      }
    });

    return () => {
      ScreenCapture.allowScreenCaptureAsync();
      appStateSub.remove();
      // Wipe clipboard if copied on screen exit for security
      if (clipboardTimeoutRef.current) {
        clearTimeout(clipboardTimeoutRef.current);
        clearInterval(countdownIntervalRef.current);
        Clipboard.setStringAsync('');
      }
    };
  }, []);

  const loadPhrase = async () => {
    setIsLoading(true);
    try {
      const mnemonic = await getMnemonic();
      if (!mnemonic) {
        Alert.alert('Error', 'Could not load recovery phrase. Please try again.');
        navigation.goBack();
        return;
      }
      setWords(mnemonic.split(' '));
    } catch {
      Alert.alert('Authentication Required', 'Please authenticate to view your recovery phrase.');
      navigation.goBack();
    } finally {
      setIsLoading(false);
    }
  };

  const copyPhrase = async () => {
    if (words.length === 0) return;
    await Clipboard.setStringAsync(words.join(' '));
    setIsCopied(true);

    // Clear existing timer if any
    if (clipboardTimeoutRef.current) clearTimeout(clipboardTimeoutRef.current);
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);

    // Start 60-second automated clipboard wipe
    setClearTimerSeconds(60);
    countdownIntervalRef.current = setInterval(() => {
      setClearTimerSeconds((prev) => {
        if (prev !== null && prev <= 1) {
          clearInterval(countdownIntervalRef.current);
          return null;
        }
        return prev !== null ? prev - 1 : null;
      });
    }, 1000);

    clipboardTimeoutRef.current = setTimeout(async () => {
      await Clipboard.setStringAsync('');
      setIsCopied(false);
      setClearTimerSeconds(null);
    }, 60000);

    Alert.alert(
      '🔒 Copied (Auto-Clears in 60s)',
      'Your recovery phrase was copied. For your security, the clipboard will automatically be wiped in 60 seconds.',
      [{ text: 'Understood' }]
    );
  };

  const clearClipboardNow = useCallback(async () => {
    if (clipboardTimeoutRef.current) {
      clearTimeout(clipboardTimeoutRef.current);
      clearInterval(countdownIntervalRef.current);
      await Clipboard.setStringAsync('');
    }
  }, []);

  const handleConfirmBackup = useCallback(async () => {
    await clearClipboardNow();

    // C-17: Authenticate BEFORE calling /auth/confirm-backup so the JWT exists on first onboarding
    if (autoLogin && walletAddress) {
      try {
        await login(walletAddress);
        try {
          await api.post('/auth/confirm-backup');
        } catch {
          // Non-fatal
        }
      } catch (err: any) {
        Alert.alert('Login Failed', err.message || 'Could not complete sign in.');
      }
      return;
    }

    try {
      await api.post('/auth/confirm-backup');
    } catch {
      // Non-fatal
    }
    navigation?.goBack();
  }, [autoLogin, walletAddress, login, navigation, clearClipboardNow]);

  const handleRemindLater = useCallback(async () => {
    await clearClipboardNow();
    // Do NOT mark phrase as backed up when user taps "Remind me later"
    navigation?.goBack();
  }, [navigation, clearClipboardNow]);

  if (isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
          Authenticating with secure enclave…
        </Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {/* Background Multitasking Privacy Shield */}
      {isBackgroundShieldActive && (
        <View style={styles.privacyShield}>
          <Ionicons name="shield-checkmark" size={64} color="#9efc65" />
          <Text style={styles.privacyShieldTitle}>ChainBudget Security Shield</Text>
          <Text style={styles.privacyShieldText}>Sensitive key material protected</Text>
        </View>
      )}

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: Math.max(insets.top, 16) + 20, paddingBottom: Math.max(insets.bottom, 20) + 28 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={[styles.iconWrap, { backgroundColor: colors.anchorDark }]}>
            <Ionicons name="document-text" size={28} color={colors.accentYellow} />
          </View>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Backup Recovery Phrase</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Write down these 12 words in order and store them somewhere safe.
            This is the only way to restore your account on a new device.
          </Text>
        </View>

        {/* Warning */}
        <View
          style={[
            styles.warningBanner,
            { backgroundColor: colors.warningBg, borderColor: colors.warningBorder },
          ]}
        >
          <Ionicons name="warning" size={16} color={colors.warning} />
          <Text style={[styles.warningText, { color: isDark ? colors.accentYellow : '#122020' }]}>
            Never share this phrase with anyone. ChainBudget staff will never ask for it.
          </Text>
        </View>

        {/* 12-word grid */}
        <View style={styles.wordGrid}>
          {words.map((word, idx) => (
            <View
              key={idx}
              style={[
                styles.wordCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.wordNum, { color: isDark ? colors.accentLime : colors.textMuted }]}>
                {idx + 1}.
              </Text>
              <Text style={[styles.wordText, { color: colors.textPrimary }]}>{word}</Text>
            </View>
          ))}
        </View>

        {/* Copy button */}
        <ScaleButton
          onPress={copyPhrase}
          style={[
            styles.copyBtn,
            { backgroundColor: colors.surface, borderColor: colors.borderStrong },
          ]}
        >
          <Ionicons name={isCopied ? 'checkmark' : 'copy-outline'} size={18} color={colors.textPrimary} />
          <Text style={[styles.copyBtnText, { color: colors.textPrimary }]}>
            {isCopied
              ? clearTimerSeconds !== null
                ? `Copied (Wipes in ${clearTimerSeconds}s)`
                : 'Copied!'
              : 'Copy Phrase'}
          </Text>
        </ScaleButton>

        {/* 60s Clipboard Notification */}
        {clearTimerSeconds !== null && (
          <View
            style={[
              styles.timerBadge,
              { backgroundColor: colors.anchorDark, borderColor: 'rgba(158, 252, 101, 0.28)' },
            ]}
          >
            <Ionicons name="timer-outline" size={14} color={colors.accentLime} />
            <Text style={[styles.timerBadgeText, { color: colors.accentLime }]}>
              Clipboard auto-clear active: {clearTimerSeconds} seconds remaining
            </Text>
          </View>
        )}

        {/* Confirmation checkbox */}
        <TouchableOpacity
          style={styles.confirmRow}
          onPress={() => setIsConfirmed(!isConfirmed)}
          activeOpacity={0.7}
        >
          <View
            style={[
              styles.checkbox,
              {
                borderColor: isConfirmed ? colors.primary : colors.borderStrong,
                backgroundColor: isConfirmed ? colors.primary : 'transparent',
              },
            ]}
          >
            {isConfirmed && <Ionicons name="checkmark" size={14} color={colors.textInverse} />}
          </View>
          <Text style={[styles.confirmText, { color: colors.textSecondary }]}>
            I have written down or saved my recovery phrase.
          </Text>
        </TouchableOpacity>

        {/* Done / Skip */}
        <ScaleButton
          style={[
            styles.doneBtn,
            { backgroundColor: isDark ? colors.accentLime : colors.anchorDark },
            !isConfirmed && styles.doneBtnDisabled,
          ]}
          onPress={handleConfirmBackup}
          disabled={!isConfirmed}
        >
          <Text style={[styles.doneBtnText, { color: isDark ? '#0b0b0c' : colors.accentLime }]}>
            {autoLogin ? 'Done — Enter App' : 'Done'}
          </Text>
        </ScaleButton>

        {!autoLogin && (
          <TouchableOpacity onPress={handleRemindLater} style={styles.skipBtn}>
            <Text style={[styles.skipBtnText, { color: colors.textMuted }]}>Remind me later</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, paddingHorizontal: 24 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { fontSize: 14 },
  header: { alignItems: 'center', marginBottom: 20 },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: { fontSize: 24, fontWeight: '900', letterSpacing: -0.4, textAlign: 'center', marginBottom: 8 },
  subtitle: { fontSize: 13.5, textAlign: 'center', lineHeight: 21 },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginBottom: 20,
  },
  warningText: { flex: 1, fontSize: 12.5, fontWeight: '600', lineHeight: 19 },
  wordGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 18,
  },
  wordCard: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  wordNum: { fontFamily: 'monospace', fontSize: 12, fontWeight: '800', minWidth: 22 },
  wordText: { fontFamily: 'monospace', fontSize: 14, fontWeight: '700' },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 14,
    marginBottom: 12,
  },
  copyBtnText: { fontWeight: '800', fontSize: 14 },
  timerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 18,
  },
  timerBadgeText: { fontSize: 12, fontWeight: '700' },
  confirmRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 22 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  confirmText: { flex: 1, fontSize: 13.5, lineHeight: 20 },
  doneBtn: {
    borderRadius: 999,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  doneBtnDisabled: { opacity: 0.35 },
  doneBtnText: { fontWeight: '800', fontSize: 16 },
  skipBtn: { alignItems: 'center', paddingVertical: 8 },
  skipBtnText: { fontSize: 14 },
  privacyShield: {
    ...(StyleSheet.absoluteFill as object),
    backgroundColor: '#0b0b0c',
    zIndex: 9999,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  privacyShieldTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '800',
    marginTop: 20,
    marginBottom: 8,
  },
  privacyShieldText: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 14,
    textAlign: 'center',
  },
});
