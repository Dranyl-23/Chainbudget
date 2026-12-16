/**
 * PinPromptModal.tsx
 *
 * Fail-closed App PIN fallback modal used whenever a sensitive action (approvals,
 * escrow release) is attempted on a device without hardware biometrics/passcode (H-03, D-6).
 */

import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { useAppLock } from '../context/AppLockContext';
import { PIN_LENGTH, getPinLockoutState } from '../lib/pinSecurity';

interface PinPromptModalProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
  onSuccess: () => void;
  onCancel: () => void;
}

export default function PinPromptModal({
  visible,
  title = 'Verify App PIN',
  subtitle = 'Enter your 6-digit App PIN to authorize this action.',
  onSuccess,
  onCancel,
}: PinPromptModalProps) {
  const { colors } = useTheme();
  const { verifyPin } = useAppLock();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (visible) {
      setPin('');
      setError(null);
      getPinLockoutState()
        .then((s) => {
          if (s.remainingSeconds > 0) {
            setError(`Locked out for ${s.remainingSeconds}s after too many failed attempts.`);
          }
        })
        .catch(() => {});
    }
  }, [visible]);

  const handleSubmit = async () => {
    if (pin.length !== PIN_LENGTH || verifying) return;
    setVerifying(true);
    setError(null);
    try {
      const ok = await verifyPin(pin);
      if (ok) {
        setPin('');
        onSuccess();
      } else {
        const state = await getPinLockoutState();
        if (state.remainingSeconds > 0) {
          setError(`Too many attempts. Locked for ${state.remainingSeconds}s.`);
        } else {
          setError('Incorrect App PIN. Please try again.');
        }
        setPin('');
      }
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        behavior="padding"
        style={{
          flex: 1,
          backgroundColor: colors.modalBackdrop,
          justifyContent: 'center',
          alignItems: 'center',
          padding: 24,
        }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: 360,
            backgroundColor: colors.card,
            borderRadius: 28,
            borderWidth: 1,
            borderColor: colors.border,
            padding: 24,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 12,
                backgroundColor: colors.anchorDark,
                alignItems: 'center',
                justifyContent: 'center',
                marginRight: 10,
              }}
            >
              <Ionicons name="keypad-outline" size={18} color={colors.accentLime} />
            </View>
            <Text style={{ color: colors.textPrimary, fontSize: 17, fontWeight: '800' }}>
              {title}
            </Text>
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 16 }}>
            {subtitle}
          </Text>

          <TextInput
            value={pin}
            onChangeText={(val) => setPin(val.replace(/[^0-9]/g, '').slice(0, PIN_LENGTH))}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={PIN_LENGTH}
            placeholder="••••••"
            placeholderTextColor={colors.inputPlaceholder}
            autoFocus
            style={{
              backgroundColor: colors.inputBackground,
              borderColor: error ? colors.error : colors.inputBorder,
              borderWidth: 1,
              borderRadius: 16,
              color: colors.textPrimary,
              fontSize: 22,
              letterSpacing: 10,
              textAlign: 'center',
              paddingVertical: 12,
              marginBottom: 12,
            }}
          />

          {error && (
            <Text style={{ color: colors.error, fontSize: 12, marginBottom: 12, textAlign: 'center' }}>
              {error}
            </Text>
          )}

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity
              onPress={onCancel}
              style={{
                flex: 1,
                paddingVertical: 13,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                alignItems: 'center',
              }}
            >
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleSubmit}
              disabled={pin.length !== PIN_LENGTH || verifying}
              style={{
                flex: 1,
                paddingVertical: 13,
                borderRadius: 999,
                backgroundColor: pin.length === PIN_LENGTH ? colors.primary : colors.surface,
                alignItems: 'center',
              }}
            >
              {verifying ? (
                <ActivityIndicator color={colors.textInverse} size="small" />
              ) : (
                <Text
                  style={{
                    color: pin.length === PIN_LENGTH ? colors.textInverse : colors.textMuted,
                    fontWeight: '800',
                  }}
                >
                  Confirm
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
