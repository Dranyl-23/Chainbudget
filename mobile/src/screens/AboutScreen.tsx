import React from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Image,
  Linking,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import appConfig from '../../app.json';

const APP_VERSION = appConfig.expo.version;

export default function AboutScreen() {
  const { colors, isDark } = useTheme();

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 20, paddingBottom: 50 }}
      showsVerticalScrollIndicator={false}
    >
      {/* Brand Hero Card (Overtake Anchor Dark) */}
      <View
        style={{
          backgroundColor: colors.anchorDark,
          borderColor: 'rgba(158, 252, 101, 0.22)',
          borderWidth: 1,
          borderRadius: 28,
          padding: 24,
          alignItems: 'center',
          marginBottom: 20,
        }}
      >
        <Image
          source={require('../../assets/3D-Chainbudget.png')}
          style={{ width: 124, height: 124, marginBottom: 16 }}
          resizeMode="contain"
        />
        <Text style={{ color: '#ffffff', fontSize: 24, fontWeight: '900', marginBottom: 6 }}>
          ChainBudget Mobile
        </Text>
        <View
          style={{
            backgroundColor: 'rgba(158, 252, 101, 0.14)',
            borderColor: 'rgba(158, 252, 101, 0.32)',
            borderWidth: 1,
            borderRadius: 999,
            paddingHorizontal: 14,
            paddingVertical: 4,
            marginBottom: 14,
          }}
        >
          <Text style={{ color: colors.accentLime, fontSize: 12, fontWeight: '800' }}>
            Version {APP_VERSION} (Capstone Edition)
          </Text>
        </View>
        <Text style={{ color: '#b7bcbc', fontSize: 13, textAlign: 'center', lineHeight: 20 }}>
          A Transparent & Accountable On-Chain Budget Dissemination System with Gasless Multi-Signature Approvals, Two-Party Escrow, and AI-Powered Verification.
        </Text>
      </View>

      {/* Highlights & Key Modules */}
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
        Key System Features
      </Text>
      <View
        style={{
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: 24,
          padding: 16,
          marginBottom: 20,
          gap: 14,
        }}
      >
        {[
          {
            icon: 'shield-checkmark',
            bg: colors.anchorDark,
            fg: colors.accentLime,
            title: 'Polygon Smart Contracts',
            desc: 'Every fund allocation and disbursement is permanently recorded on Polygon Amoy testnet.',
          },
          {
            icon: 'finger-print',
            bg: colors.accentLime,
            fg: '#0b0b0c',
            title: 'Non-Custodial Cryptography',
            desc: 'Private keys and BIP-39 mnemonic phrases are hardware-isolated in on-device SecureStore.',
          },
          {
            icon: 'people',
            bg: colors.accentPink,
            fg: '#0b0b0c',
            title: 'DAO Governance & Soulbound SBTs',
            desc: 'Role-based multi-tier approval thresholds for enterprise and student organizations.',
          },
          {
            icon: 'sparkles',
            bg: colors.accentYellow,
            fg: '#0b0b0c',
            title: 'Gemini AI Receipt OCR',
            desc: 'Automated invoice validation, anomaly detection, and budget discrepancy flagging.',
          },
        ].map((feat, idx) => (
          <View key={idx} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 13,
                backgroundColor: feat.bg,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name={feat.icon as any} size={19} color={feat.fg} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.textPrimary, fontSize: 13.5, fontWeight: '800', marginBottom: 2 }}>
                {feat.title}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 16 }}>
                {feat.desc}
              </Text>
            </View>
          </View>
        ))}
      </View>

      {/* Tech Stack Badges */}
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
        Technology Stack
      </Text>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 24,
        }}
      >
        {[
          'React Native (Expo)',
          'Polygon POS',
          'Solidity',
          'Node.js / Express',
          'MongoDB Atlas',
          'Pinata IPFS',
          'Google Gemini AI',
          'Ethers.js v6',
          'Tailwind / NativeWind',
        ].map((tech, idx) => (
          <View
            key={idx}
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 999,
              paddingHorizontal: 13,
              paddingVertical: 7,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: '700' }}>
              {tech}
            </Text>
          </View>
        ))}
      </View>

      {/* Project & University Footer */}
      <View
        style={{
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : '#F8FAFC',
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: 18,
          padding: 16,
          alignItems: 'center',
        }}
      >
        <Text style={{ color: colors.textPrimary, fontSize: 13, fontWeight: '700', marginBottom: 4 }}>
          ChainBudget Research & Development
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: 11.5, textAlign: 'center', lineHeight: 16 }}>
          Undergraduate Capstone Project • College of Information and Computing Sciences
        </Text>
      </View>
    </ScrollView>
  );
}
