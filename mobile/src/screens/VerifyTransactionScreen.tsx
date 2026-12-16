import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Keyboard, Modal, StyleSheet, KeyboardAvoidingView, Platform, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { CameraView, useCameraPermissions, BarcodeScanningResult } from 'expo-camera';
import { useTheme } from '../context/ThemeContext';
import { triggerLightHaptic } from '../lib/biometrics';

const VALID_VERIFY_ID_REGEX = /^(0x[0-9a-fA-F]{64}|[0-9a-fA-F]{24}|\d+)$/;

function normalizeVerifyHashOrId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Extract tx hash if scanned QR contains a PolygonScan or verify URL
  const txMatch = trimmed.match(/0x[0-9a-fA-F]{64}/);
  if (txMatch) return txMatch[0];
  if (VALID_VERIFY_ID_REGEX.test(trimmed)) return trimmed;
  return null;
}

export default function VerifyTransactionScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const [hash, setHash] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  const handleVerify = () => {
    Keyboard.dismiss();
    const cleaned = normalizeVerifyHashOrId(hash);
    if (!cleaned) {
      Alert.alert('Invalid Hash or ID', 'Please enter a valid Polygon transaction hash (0x + 64 hex chars) or 24-character transaction ID.');
      return;
    }
    navigation.navigate('VerificationReport', { hash: cleaned });
  };

  const handleScanQR = async () => {
    await triggerLightHaptic();
    if (!permission) return;
    if (!permission.granted) {
      const { granted } = await requestPermission();
      if (!granted) {
        Alert.alert('Camera Required', 'Camera permissions are required to scan QR codes.');
        return;
      }
    }
    setIsScanning(true);
  };

  const handleBarcodeScanned = (result: BarcodeScanningResult) => {
    // Only accept the first valid scan
    setIsScanning(false);

    // L-35: Validate scanned payload format before navigating
    const scannedHash = normalizeVerifyHashOrId(result.data || '');
    if (!scannedHash) {
      Alert.alert('Invalid QR Code', 'Scanned QR code does not contain a valid ChainBudget transaction hash or ID.');
      return;
    }
    setHash(scannedHash);
    navigation.navigate('VerificationReport', { hash: scannedHash });
  };

  const hasInput = Boolean(hash.trim());

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <KeyboardAwareScrollView
        contentContainerStyle={{ flexGrow: 1, paddingBottom: Math.max(insets.bottom, 24) + 40 }}
        keyboardShouldPersistTaps="handled"
        enableOnAndroid={true}
        enableAutomaticScroll={true}
        extraScrollHeight={Platform.OS === 'android' ? 90 : 50}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Header */}
        <View
          style={{
            paddingTop: (insets.top || 0) + 12,
            paddingHorizontal: 20,
            paddingBottom: 12,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <TouchableOpacity
            onPress={() => {
              triggerLightHaptic();
              navigation.goBack();
            }}
            style={{
              width: 40,
              height: 40,
              borderRadius: 999,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 17 }}>
            Verify Transaction
          </Text>
          <View style={{ width: 40 }} />
        </View>

        <View style={{ flex: 1, paddingHorizontal: 20, paddingTop: 12, justifyContent: 'center' }}>
          {/* Overtake Anchor Hero Card */}
          <View
            style={{
              backgroundColor: colors.anchorDark,
              borderRadius: 28,
              padding: 24,
              alignItems: 'center',
              marginBottom: 20,
              borderWidth: 1,
              borderColor: 'rgba(158, 252, 101, 0.22)',
            }}
          >
            <View
              style={{
                width: 60,
                height: 60,
                borderRadius: 22,
                backgroundColor: 'rgba(158, 252, 101, 0.14)',
                borderWidth: 1,
                borderColor: 'rgba(158, 252, 101, 0.3)',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 14,
              }}
            >
              <Ionicons name="shield-checkmark" size={30} color={colors.accentLime} />
            </View>
            <Text
              style={{ color: '#ffffff', fontSize: 24, fontWeight: '900', textAlign: 'center', marginBottom: 6 }}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              Audit a Receipt
            </Text>
            <Text style={{ color: '#b7bcbc', fontSize: 13.5, textAlign: 'center', lineHeight: 20 }}>
              Enter a Polygon transaction hash (`0x...`) or receipt ID to cryptographically verify authenticity on-chain.
            </Text>
          </View>

          {/* Input Section */}
          <View
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 26,
              padding: 20,
              marginBottom: 20,
            }}
          >
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 11,
                fontWeight: '800',
                textTransform: 'uppercase',
                letterSpacing: 1,
                marginBottom: 10,
                marginLeft: 4,
              }}
            >
              Transaction Hash or Receipt ID
            </Text>
            <TextInput
              style={{
                color: colors.textPrimary,
                backgroundColor: colors.inputBackground,
                borderColor: colors.inputBorder,
                borderWidth: 1,
                borderRadius: 16,
                paddingHorizontal: 16,
                paddingVertical: 14,
                marginBottom: 16,
                fontFamily: 'monospace',
                fontSize: 13,
              }}
              placeholder="0x..."
              placeholderTextColor={colors.inputPlaceholder}
              value={hash}
              onChangeText={setHash}
              autoCapitalize="none"
              autoCorrect={false}
              selectionColor={colors.primary}
            />

            <TouchableOpacity
              onPress={handleVerify}
              disabled={!hasInput}
              activeOpacity={0.85}
              style={{
                width: '100%',
                paddingVertical: 15,
                borderRadius: 999,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: hasInput
                  ? isDark
                    ? colors.accentLime
                    : colors.anchorDark
                  : colors.cardGlass,
                borderWidth: hasInput ? 0 : 1,
                borderColor: colors.border,
              }}
            >
              <Text
                style={{
                  fontWeight: '800',
                  fontSize: 16,
                  color: hasInput
                    ? isDark
                      ? '#0b0b0c'
                      : colors.accentLime
                    : colors.textMuted,
                }}
              >
                Verify Now
              </Text>
              {hasInput && (
                <Ionicons
                  name="arrow-forward"
                  size={18}
                  color={isDark ? '#0b0b0c' : colors.accentLime}
                  style={{ marginLeft: 8 }}
                />
              )}
            </TouchableOpacity>
          </View>

          {/* OR Divider */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 20 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
            <Text
              style={{
                color: colors.textMuted,
                marginHorizontal: 14,
                fontWeight: '800',
                fontSize: 11,
                letterSpacing: 1,
              }}
            >
              OR
            </Text>
            <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
          </View>

          {/* Scan QR Button */}
          <TouchableOpacity
            onPress={handleScanQR}
            activeOpacity={0.85}
            style={{
              width: '100%',
              backgroundColor: colors.card,
              borderColor: colors.borderStrong,
              borderWidth: 1,
              paddingVertical: 16,
              paddingHorizontal: 20,
              borderRadius: 999,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="qr-code-outline" size={20} color={colors.textPrimary} style={{ marginRight: 10 }} />
            <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 15 }}>
              Scan Receipt QR Code
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAwareScrollView>

      {/* QR Scanner Modal */}
      <Modal
        visible={isScanning}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setIsScanning(false)}
      >
        <View style={{ flex: 1, backgroundColor: '#0b0b0c' }}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{
              barcodeTypes: ['qr'],
            }}
            onBarcodeScanned={isScanning ? handleBarcodeScanned : undefined}
          />

          {/* Scanner Overlay UI */}
          <View style={{ flex: 1, justifyContent: 'space-between', padding: 24, paddingTop: 64, paddingBottom: 48 }}>
            <View style={{ alignItems: 'center' }}>
              <View
                style={{
                  backgroundColor: 'rgba(18, 32, 32, 0.86)',
                  borderColor: 'rgba(158, 252, 101, 0.35)',
                  borderWidth: 1,
                  borderRadius: 999,
                  paddingHorizontal: 16,
                  paddingVertical: 8,
                  marginBottom: 10,
                }}
              >
                <Text style={{ color: '#9efc65', fontWeight: '800', fontSize: 14 }}>
                  Scan Receipt QR Code
                </Text>
              </View>
              <Text style={{ color: '#ffffff', textAlign: 'center', paddingHorizontal: 20, fontSize: 13 }}>
                Point your camera at a ChainBudget receipt QR code to verify it.
              </Text>
            </View>

            {/* Target Reticle */}
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', marginVertical: 32 }} pointerEvents="none">
              <View
                style={{
                  width: 256,
                  height: 256,
                  borderWidth: 2.5,
                  borderColor: '#9efc65',
                  borderRadius: 28,
                  backgroundColor: 'rgba(158, 252, 101, 0.08)',
                }}
              />
            </View>

            {/* Cancel Button */}
            <TouchableOpacity
              onPress={() => setIsScanning(false)}
              style={{
                width: '100%',
                backgroundColor: 'rgba(18, 32, 32, 0.92)',
                paddingVertical: 15,
                borderRadius: 999,
                alignItems: 'center',
                borderWidth: 1,
                borderColor: 'rgba(255, 255, 255, 0.2)',
              }}
            >
              <Text style={{ color: '#ffffff', fontWeight: '800', fontSize: 16 }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}
