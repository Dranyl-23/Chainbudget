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
      <View
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.72)',
          justifyContent: 'center',
          alignItems: 'center',
          padding: 24,
        }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: 360,
            backgroundColor: colors.surface,
            borderRadius: 24,
            borderWidth: 1,
            borderColor: colors.border,
            padding: 22,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
            <Ionicons name="keypad-outline" size={22} color={colors.primary} style={{ marginRight: 8 }} />
            <Text style={{ color: colors.textPrimary, fontSize: 17, fontWeight: '700' }}>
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
            placeholderTextColor={colors.textMuted}
            autoFocus
            style={{
              backgroundColor: colors.cardGlass,
              borderColor: error ? colors.error : colors.border,
              borderWidth: 1,
              borderRadius: 14,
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
                paddingVertical: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.border,
                alignItems: 'center',
              }}
            >
              <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleSubmit}
              disabled={pin.length !== PIN_LENGTH || verifying}
              style={{
                flex: 1,
                paddingVertical: 12,
                borderRadius: 12,
                backgroundColor: pin.length === PIN_LENGTH ? colors.primary : colors.cardGlass,
                alignItems: 'center',
              }}
            >
              {verifying ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Text style={{ color: '#ffffff', fontWeight: '700' }}>Confirm</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}
