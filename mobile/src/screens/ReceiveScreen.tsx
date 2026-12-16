import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Share,
  Alert,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import QRCode from 'react-native-qrcode-svg';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { ethers } from 'ethers';
import { useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { useOrg } from '../context/OrgContext';
import { useTheme } from '../context/ThemeContext';
import { triggerLightHaptic, triggerSuccessHaptic } from '../lib/biometrics';
import { PROTOCOL_CONFIG } from '../config/contracts';
import api from '../lib/api';

export default function ReceiveScreen() {
  const insets = useSafeAreaInsets();
  const route = useRoute<any>();
  const { user } = useAuth();
  const { activeOrgId } = useOrg();
  const { colors, isDark } = useTheme();
  const initialSelectedOrgId = route.params?.orgId || route.params?.initialOrgId || activeOrgId || null;

  const [mode, setMode] = useState<'personal' | 'treasury'>('personal');
  const [organizations, setOrganizations] = useState<any[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(initialSelectedOrgId);
  const [customAmount, setCustomAmount] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetchOrganizations();
  }, []);

  const fetchOrganizations = async () => {
    try {
      const res = await api.get('/organizations');
      const orgs = res.data.organizations || res.data || [];
      setOrganizations(orgs);
      if (orgs.length > 0 && !selectedOrgId) {
        setSelectedOrgId(orgs[0]._id);
      }
    } catch {}
  };

  const selectedOrg = organizations.find((o) => o._id === selectedOrgId);

  // Determine active address
  const activeAddress =
    mode === 'personal'
      ? user?.walletAddress || PROTOCOL_CONFIG.contracts.masterTreasury
      : selectedOrg?.vaultAddress || selectedOrg?.contractAddress || user?.walletAddress || PROTOCOL_CONFIG.contracts.masterTreasury;

  // Construct EIP-681 Ethereum Payment URI with wei-denominated value when amount is specified (P1-7)
  let qrValue = activeAddress;
  if (customAmount && Number(customAmount) > 0) {
    try {
      const valueWei = ethers.parseEther(customAmount.trim()).toString();
      qrValue = `ethereum:${activeAddress}@${PROTOCOL_CONFIG.network.chainId}?value=${valueWei}`;
    } catch {
      qrValue = activeAddress;
    }
  }

  const handleCopy = async () => {
    await Clipboard.setStringAsync(activeAddress);
    await triggerSuccessHaptic();
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleShare = async () => {
    await triggerLightHaptic();
    try {
      const message =
        customAmount && Number(customAmount) > 0
          ? `Requesting ${customAmount} POL to ChainBudget address: ${activeAddress}`
          : `My ChainBudget deposit address: ${activeAddress}`;
      await Share.share({
        message,
        title: 'ChainBudget Payment Address',
      });
    } catch (err: any) {
      Alert.alert('Share Error', err.message);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior="padding"
      keyboardVerticalOffset={Math.max(insets.top, 12) + 57}
    >
      <KeyboardAwareScrollView
        style={{ backgroundColor: colors.background }}
        className="flex-1"
        showsVerticalScrollIndicator={false}
        enableOnAndroid={true}
        enableAutomaticScroll={true}
        extraScrollHeight={Platform.OS === 'android' ? 100 : 60}
        contentContainerStyle={{
          paddingTop: 16,
          paddingBottom: Math.max(insets.bottom, 24) + 48,
          paddingHorizontal: 20,
        }}
        keyboardShouldPersistTaps="handled"
      >
      {/* Target Toggle: Personal Wallet vs Org Treasury */}
      <View 
        style={{ backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 999 }}
        className="flex-row p-1 mb-6 border"
      >
        <TouchableOpacity
          onPress={() => {
            triggerLightHaptic();
            setMode('personal');
          }}
          style={{
            backgroundColor: mode === 'personal' ? colors.primary : 'transparent',
            borderRadius: 999,
          }}
          className="flex-1 py-3 items-center"
        >
          <Text
            style={{ color: mode === 'personal' ? colors.textInverse : colors.textSecondary }}
            className="font-extrabold text-sm"
          >
            Personal Wallet
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => {
            triggerLightHaptic();
            setMode('treasury');
          }}
          style={{
            backgroundColor: mode === 'treasury' ? colors.primary : 'transparent',
            borderRadius: 999,
          }}
          className="flex-1 py-3 items-center"
        >
          <Text
            style={{ color: mode === 'treasury' ? colors.textInverse : colors.textSecondary }}
            className="font-extrabold text-sm"
          >
            Org Treasury
          </Text>
        </TouchableOpacity>
      </View>

      {/* Mode Sub-Header if in treasury mode with multiple orgs */}
      {mode === 'treasury' && organizations.length > 1 && (
        <View className="mb-4">
          <Text style={{ color: colors.textMuted }} className="text-xs uppercase tracking-wider mb-2 font-bold">
            Select Organization
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row gap-2">
            {organizations.map((org) => (
              <TouchableOpacity
                key={org._id}
                onPress={() => {
                  triggerLightHaptic();
                  setSelectedOrgId(org._id);
                }}
                style={{
                  backgroundColor: selectedOrgId === org._id ? colors.primary : colors.surface,
                  borderColor: selectedOrgId === org._id ? colors.primary : colors.border,
                  borderRadius: 999,
                }}
                className="px-4 py-2 border"
              >
                <Text style={{ color: selectedOrgId === org._id ? colors.textInverse : colors.textSecondary }} className="text-xs font-bold">
                  {org.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* QR Code Container (Overtake Anchor Dark Card) */}
      <View 
        style={{ backgroundColor: colors.anchorDark, borderColor: 'rgba(158, 252, 101, 0.22)' }}
        className="items-center justify-center border p-6 rounded-3xl mb-6"
      >
        <View className="bg-white p-4 rounded-3xl mb-5">
          <QRCode
            value={qrValue}
            size={200}
            color="#0b0b0c"
            backgroundColor="#ffffff"
          />
        </View>

        <Text style={{ color: '#ffffff' }} className="font-black text-base text-center mb-1">
          {mode === 'personal'
            ? 'Your Polygon Amoy Address'
            : `${selectedOrg?.name || 'Organization'} Treasury`}
        </Text>
        <Text style={{ color: '#b7bcbc' }} className="text-xs text-center mb-4">
          Scan with any Web3 wallet to transfer POL
        </Text>

        {/* Address Display Box */}
        <TouchableOpacity
          onPress={handleCopy}
          activeOpacity={0.75}
          style={{
            backgroundColor: colors.anchorDarkMuted,
            borderColor: 'rgba(158, 252, 101, 0.30)',
            borderRadius: 999,
          }}
          className="flex-row items-center border px-4 py-3 w-full justify-between"
        >
          <Text style={{ color: '#ffffff' }} className="text-xs font-mono flex-1 mr-2" numberOfLines={1}>
            {activeAddress}
          </Text>
          <View className="flex-row items-center gap-1">
            <Ionicons
              name={copied ? 'checkmark-circle' : 'copy-outline'}
              size={16}
              color={colors.accentLime}
            />
            <Text style={{ color: colors.accentLime }} className="text-xs font-extrabold">
              {copied ? 'Copied' : 'Copy'}
            </Text>
          </View>
        </TouchableOpacity>
      </View>

      {/* Optional Amount Request Input */}
      <View 
        style={{ backgroundColor: colors.surface, borderColor: colors.border }}
        className="border p-4 rounded-3xl mb-6"
      >
        <Text style={{ color: colors.textPrimary }} className="font-bold text-sm mb-2">
          Request Specific Amount (Optional)
        </Text>
        <View 
          style={{ 
            backgroundColor: colors.inputBackground,
            borderColor: colors.inputBorder,
          }}
          className="flex-row items-center border rounded-2xl px-4 py-2.5"
        >
          <TextInput
            placeholder="0.00"
            placeholderTextColor={colors.inputPlaceholder}
            keyboardType="decimal-pad"
            value={customAmount}
            onChangeText={setCustomAmount}
            style={{ color: colors.textPrimary }}
            className="flex-1 text-base font-bold"
          />
          <Text style={{ color: colors.textMuted }} className="text-sm font-extrabold ml-2">POL</Text>
        </View>
      </View>

      {/* Action Buttons: Unified Symmetrical Overtake Pills */}
      <View className="flex-row gap-3 mb-6">
        <TouchableOpacity
          onPress={handleCopy}
          activeOpacity={0.85}
          style={{
            flex: 1,
            height: 52,
            borderRadius: 999,
            backgroundColor: copied
              ? colors.accentLime
              : isDark
                ? colors.accentLime
                : colors.anchorDark,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingHorizontal: 12,
          }}
        >
          <Ionicons
            name={copied ? 'checkmark-circle' : 'copy-outline'}
            size={18}
            color={copied ? '#0b0b0c' : isDark ? '#0b0b0c' : colors.accentLime}
          />
          <Text
            style={{ color: copied ? '#0b0b0c' : isDark ? '#0b0b0c' : colors.accentLime }}
            className="font-extrabold text-sm tracking-wide"
          >
            {copied ? 'Copied!' : 'Copy Address'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleShare}
          activeOpacity={0.75}
          style={{
            flex: 1,
            height: 52,
            borderRadius: 999,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.borderStrong,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingHorizontal: 12,
          }}
        >
          <Ionicons name="share-social-outline" size={18} color={colors.textPrimary} />
          <Text style={{ color: colors.textPrimary }} className="font-extrabold text-sm tracking-wide">
            Share
          </Text>
        </TouchableOpacity>
      </View>
      </KeyboardAwareScrollView>
    </KeyboardAvoidingView>
  );
}
