import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  AppState,
  AppStateStatus,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as ScreenCapture from 'expo-screen-capture';
import { useTheme } from '../context/ThemeContext';
import { getPrivateKey, getMnemonic } from '../lib/secureStorage';
import { triggerLightHaptic, triggerErrorHaptic, triggerSuccessHaptic, authenticateWithBiometrics } from '../lib/biometrics';


export default function SecurityKeysScreen() {
  const { colors, isDark } = useTheme();

  const [activeTab, setActiveTab] = useState<'menu' | 'phrase' | 'privateKey'>('menu');
  const [keys, setKeys] = useState<{ privateKey: string; mnemonic: string } | null>(null);
  const [loadingTarget, setLoadingTarget] = useState<'phrase' | 'privateKey' | null>(null);
  const clipboardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (activeTab === 'phrase' || activeTab === 'privateKey') {
      ScreenCapture.preventScreenCaptureAsync();
    } else {
      // P1-3: Zero sensitive keys from React state immediately when returning to menu
      setKeys(null);
      ScreenCapture.allowScreenCaptureAsync();
    }

    return () => {
      ScreenCapture.allowScreenCaptureAsync();
    };
  }, [activeTab]);

  // P1-3: Clear sensitive key material from memory when backgrounded or unmounted
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState !== 'active') {
        setKeys(null);
        setActiveTab('menu');
      }
    });
    return () => {
      sub.remove();
      setKeys(null);
      if (clipboardTimerRef.current) {
        clearTimeout(clipboardTimerRef.current);
        clipboardTimerRef.current = null;
        Clipboard.setStringAsync('').catch(() => {});
      }
    };
  }, []);

  const fetchKeys = async (target: 'phrase' | 'privateKey') => {
    await triggerLightHaptic();

    // If keys are already loaded and available in this active authenticated session, switch tab immediately
    if (keys && ((target === 'phrase' && keys.mnemonic) || (target === 'privateKey' && keys.privateKey))) {
      setActiveTab(target);
      return;
    }

    // ── Step 1: Biometric gate ──────────────────────────────────────────────
    const promptMessage =
      target === 'privateKey'
        ? 'Authenticate with Biometrics / PIN to Export Private Key'
        : 'Authenticate with Biometrics / PIN to View Recovery Phrase';

    const auth = await authenticateWithBiometrics(promptMessage);
    if (!auth.success) {
      if (auth.error && auth.error !== 'Authentication canceled') {
        Alert.alert('Authentication Failed', auth.error);
      }
      return;
    }

    setLoadingTarget(target);
    try {
      // C-04 (Non-custodial): Read ONLY the requested secret directly from hardware-backed
      // SecureStore sequentially (Android BiometricPrompt rejects concurrent prompts).
      // Private keys and mnemonics never traverse the network.
      let localMnemonic = '';
      let localPrivateKey = '';

      if (target === 'phrase') {
        localMnemonic = (await getMnemonic()) || '';
      } else {
        localPrivateKey = (await getPrivateKey()) || '';
      }

      if (target === 'phrase' && !localMnemonic) {
        Alert.alert(
          'Recovery Phrase Not Found on Device',
          'ChainBudget is non-custodial — recovery phrases are stored only on your device and never on our servers. Please restore your wallet using your saved 12-word phrase.'
        );
        return;
      }

      if (target === 'privateKey' && !localPrivateKey) {
        Alert.alert(
          'Private Key Not Found on Device',
          'ChainBudget is non-custodial — wallet private keys are stored only on your device. Please restore your wallet using your 12-word recovery phrase.'
        );
        return;
      }

      setKeys((prev) => ({
        mnemonic: target === 'phrase' ? localMnemonic : prev?.mnemonic || '',
        privateKey: target === 'privateKey' ? localPrivateKey : prev?.privateKey || '',
      }));
      setActiveTab(target);
    } catch (err: any) {
      await triggerErrorHaptic();
      const message: string =
        err?.message ||
        'Could not unlock device secure storage. Please verify your device security settings.';
      Alert.alert('Key Access Failed', message);
    } finally {
      setLoadingTarget(null);
    }
  };


  const copyToClipboard = async (text: string, label: string) => {
    await Clipboard.setStringAsync(text);
    await triggerSuccessHaptic();

    if (clipboardTimerRef.current) {
      clearTimeout(clipboardTimerRef.current);
    }
    // Auto-clear clipboard in 60 seconds
    clipboardTimerRef.current = setTimeout(async () => {
      clipboardTimerRef.current = null;
      try {
        await Clipboard.setStringAsync('');
      } catch {}
    }, 60000);

    Alert.alert(
      '🔒 Copied to Clipboard',
      `${label} copied. For your security, the clipboard will automatically be cleared in 60 seconds.`
    );
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 20, paddingBottom: 50 }}
      showsVerticalScrollIndicator={false}
    >
      {/* Top Banner (Overtake Anchor Dark Vault Card) */}
      <View
        style={{
          backgroundColor: colors.anchorDark,
          borderColor: 'rgba(158, 252, 101, 0.22)',
          borderWidth: 1,
          borderRadius: 28,
          padding: 20,
          marginBottom: 20,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              backgroundColor: 'rgba(158, 252, 101, 0.14)',
              borderColor: 'rgba(158, 252, 101, 0.30)',
              borderWidth: 1,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="shield-checkmark" size={24} color={colors.accentLime} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#ffffff', fontSize: 16, fontWeight: '900' }}>
              Web3 Hardware Vault
            </Text>
            <Text style={{ color: colors.accentLime, fontSize: 12, fontWeight: '600' }}>
              Non-Custodial BIP-39 Cryptographic Storage
            </Text>
          </View>
        </View>

        <Text style={{ color: '#b7bcbc', fontSize: 12.5, lineHeight: 18 }}>
          Your cryptographic keys never touch external servers. They are generated and stored exclusively within the physical device's SecureStore keychain.
        </Text>
      </View>

      {/* Main Mode 1: Selection Menu */}
      {activeTab === 'menu' && (
        <View>
          <Text
            style={{
              color: colors.textMuted,
              fontSize: 11.5,
              fontWeight: '800',
              textTransform: 'uppercase',
              letterSpacing: 1.2,
              marginBottom: 10,
              marginLeft: 4,
            }}
          >
            Security Credentials
          </Text>

          {/* Option 1: View Seed Phrase */}
          <TouchableOpacity
            onPress={() => fetchKeys('phrase')}
            disabled={loadingTarget !== null}
            activeOpacity={0.8}
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              padding: 18,
              borderRadius: 20,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flex: 1 }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 14,
                  backgroundColor: 'rgba(249, 115, 22, 0.15)',
                  borderColor: 'rgba(249, 115, 22, 0.3)',
                  borderWidth: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="document-text-outline" size={22} color="#f97316" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: '700', marginBottom: 2 }}>
                  Backup Recovery Seed Phrase
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  12-word secret mnemonic for wallet recovery
                </Text>
              </View>
            </View>
            {loadingTarget === 'phrase' ? (
              <ActivityIndicator color="#f97316" />
            ) : (
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            )}
          </TouchableOpacity>

          {/* Option 2: Export Private Key */}
          <TouchableOpacity
            onPress={() => fetchKeys('privateKey')}
            disabled={loadingTarget !== null}
            activeOpacity={0.8}
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              padding: 18,
              borderRadius: 20,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 24,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flex: 1 }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 14,
                  backgroundColor: 'rgba(239, 68, 68, 0.15)',
                  borderColor: 'rgba(239, 68, 68, 0.3)',
                  borderWidth: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="key-outline" size={22} color="#EF4444" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: '700', marginBottom: 2 }}>
                  Export Wallet Private Key
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  Raw 256-bit hexadecimal private key
                </Text>
              </View>
            </View>
            {loadingTarget === 'privateKey' ? (
              <ActivityIndicator color="#EF4444" />
            ) : (
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            )}
          </TouchableOpacity>

          {/* Hardware Security Verification Box */}
          <View
            style={{
              backgroundColor: colors.primaryMuted,
              borderColor: colors.primary + '30',
              borderWidth: 1,
              borderRadius: 18,
              padding: 16,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Ionicons name="lock-closed" size={22} color={colors.primary} />
            <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18, flex: 1 }}>
              Biometric verification (Face ID / Fingerprint) is strictly required before sensitive keys can be decrypted in memory.
            </Text>
          </View>
        </View>
      )}

      {/* Main Mode 2: Seed Phrase Display */}
      {activeTab === 'phrase' && keys && (
        <View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text
              style={{
                color: colors.textMuted,
                fontSize: 11.5,
                fontWeight: '800',
                textTransform: 'uppercase',
                letterSpacing: 1.2,
              }}
            >
              12-Word Secret Recovery Phrase
            </Text>
            <TouchableOpacity
              onPress={() => setActiveTab('menu')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
            >
              <Ionicons name="arrow-back" size={14} color={colors.primary} />
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>Back to Menu</Text>
            </TouchableOpacity>
          </View>

          <View
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 22,
              padding: 16,
              marginBottom: 16,
            }}
          >
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              {keys.mnemonic.split(' ').map((word, index) => (
                <View
                  key={index}
                  style={{
                    backgroundColor: isDark ? 'rgba(0,0,0,0.4)' : colors.backgroundSecondary,
                    borderColor: colors.border,
                    borderWidth: 1,
                    borderRadius: 14,
                    padding: 12,
                    width: '48%',
                    flexDirection: 'row',
                    alignItems: 'center',
                    marginBottom: 10,
                  }}
                >
                  <Text style={{ color: '#F97316', fontFamily: 'monospace', fontSize: 12, fontWeight: '700', marginRight: 8 }}>
                    {index + 1}.
                  </Text>
                  <Text style={{ color: colors.textPrimary, fontFamily: 'monospace', fontSize: 14, fontWeight: '600' }}>
                    {word}
                  </Text>
                </View>
              ))}
            </View>

            <TouchableOpacity
              onPress={() => copyToClipboard(keys.mnemonic, 'Recovery Seed Phrase')}
              activeOpacity={0.85}
              style={{
                backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
                borderRadius: 999,
                paddingVertical: 14,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: 8,
                gap: 8,
              }}
            >
              <Ionicons name="copy-outline" size={18} color={isDark ? '#0b0b0c' : colors.accentLime} />
              <Text style={{ color: isDark ? '#0b0b0c' : colors.accentLime, fontWeight: '800', fontSize: 14 }}>
                Copy 12-Word Phrase
              </Text>
            </TouchableOpacity>
          </View>

          <View
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              borderColor: 'rgba(239, 68, 68, 0.3)',
              borderWidth: 1,
              borderRadius: 16,
              padding: 14,
            }}
          >
            <Text style={{ color: '#EF4444', fontSize: 12, fontWeight: '700', marginBottom: 2 }}>
              Warning: Never Share Your Secret Phrase
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 11.5, lineHeight: 16 }}>
              Anyone with these 12 words can access and transfer your funds. ChainBudget staff will never ask for your recovery phrase.
            </Text>
          </View>
        </View>
      )}

      {/* Main Mode 3: Private Key Display */}
      {activeTab === 'privateKey' && keys && (
        <View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text
              style={{
                color: colors.textMuted,
                fontSize: 11.5,
                fontWeight: '800',
                textTransform: 'uppercase',
                letterSpacing: 1.2,
              }}
            >
              Raw Private Key
            </Text>
            <TouchableOpacity
              onPress={() => setActiveTab('menu')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
            >
              <Ionicons name="arrow-back" size={14} color={colors.primary} />
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>Back to Menu</Text>
            </TouchableOpacity>
          </View>

          <View
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 22,
              padding: 16,
              marginBottom: 16,
            }}
          >
            <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 8 }}>
              Hexadecimal Key:
            </Text>
            <View
              style={{
                backgroundColor: isDark ? 'rgba(0,0,0,0.5)' : colors.backgroundSecondary,
                borderColor: colors.border,
                borderWidth: 1,
                borderRadius: 14,
                padding: 14,
                marginBottom: 14,
              }}
            >
              <Text
                style={{
                  color: '#EF4444',
                  fontFamily: 'monospace',
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: '600',
                }}
              >
                {keys.privateKey}
              </Text>
            </View>

            <TouchableOpacity
              onPress={() => copyToClipboard(keys.privateKey, 'Private Key')}
              activeOpacity={0.85}
              style={{
                backgroundColor: colors.errorBg,
                borderColor: colors.errorBorder,
                borderWidth: 1.5,
                borderRadius: 999,
                paddingVertical: 14,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              <Ionicons name="copy-outline" size={18} color={colors.error} />
              <Text style={{ color: colors.error, fontWeight: '800', fontSize: 14 }}>
                Copy Private Key
              </Text>
            </TouchableOpacity>
          </View>

          <View
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              borderColor: 'rgba(239, 68, 68, 0.3)',
              borderWidth: 1,
              borderRadius: 16,
              padding: 14,
            }}
          >
            <Text style={{ color: '#EF4444', fontSize: 12, fontWeight: '700', marginBottom: 2 }}>
              High Risk Security Item
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 11.5, lineHeight: 16 }}>
              This private key controls your on-chain wallet. Do not paste it in untrusted apps or websites.
            </Text>
          </View>
        </View>
      )}
    </ScrollView>
  );
}
