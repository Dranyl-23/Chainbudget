import React from 'react';
import { View, Text, TouchableOpacity, Image, ScrollView, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { triggerLightHaptic } from '../lib/biometrics';

export default function WelcomeLandingScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { colors, isDark } = useTheme();

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: 22,
          paddingTop: Math.max(insets.top, 14) + 10,
          paddingBottom: Math.max(insets.bottom, 16) + 14,
        }}
      >
        {/* Top Bar: Brand Pill & Theme Toggle */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 22,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: colors.anchorDark,
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 999,
            }}
          >
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: colors.accentLime,
              }}
            />
            <Text
              style={{
                color: colors.accentLime,
                fontSize: 11,
                fontWeight: '800',
                letterSpacing: 0.6,
              }}
            >
              POLYGON AMOY · LIVE
            </Text>
          </View>
        </View>

        {/* Overtake Hero Bento Anchor Card */}
        <View
          style={{
            backgroundColor: colors.anchorDark,
            borderRadius: 30,
            padding: 24,
            alignItems: 'center',
            marginBottom: 20,
            borderWidth: 1,
            borderColor: 'rgba(158, 252, 101, 0.16)',
            overflow: 'hidden',
          }}
        >
          <Image
            source={require('../../assets/3D-Chainbudget.png')}
            style={{
              width: Math.min(screenWidth * 0.34, 140),
              height: Math.min(screenWidth * 0.34, 140),
              marginBottom: 12,
            }}
            resizeMode="contain"
          />

          <Text
            style={{
              fontSize: 36,
              fontWeight: '900',
              letterSpacing: -1,
              textAlign: 'center',
              marginBottom: 6,
            }}
          >
            <Text style={{ color: '#ffffff' }}>Chain</Text>
            <Text style={{ color: colors.accentLime }}>Budget</Text>
          </Text>

          <View
            style={{
              backgroundColor: 'rgba(158, 252, 101, 0.14)',
              borderColor: 'rgba(158, 252, 101, 0.3)',
              borderWidth: 1,
              paddingHorizontal: 12,
              paddingVertical: 4,
              borderRadius: 999,
              marginBottom: 12,
            }}
          >
            <Text style={{ color: colors.accentLime, fontSize: 12, fontWeight: '800' }}>
              Transparent & Accountable
            </Text>
          </View>

          <Text
            style={{
              color: 'rgba(255, 255, 255, 0.72)',
              fontSize: 14,
              textAlign: 'center',
              lineHeight: 21,
              marginBottom: 20,
            }}
          >
            The open on-chain ledger for institutional budget transparency. Powered by Polygon and AI.
          </Text>

          {/* Primary Electric Lime Pill CTA */}
          <TouchableOpacity
            onPress={() => {
              triggerLightHaptic();
              navigation.navigate('Login');
            }}
            activeOpacity={0.88}
            style={{
              width: '100%',
              backgroundColor: colors.accentLime,
              borderRadius: 999,
              paddingVertical: 15,
              paddingHorizontal: 20,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              shadowColor: colors.accentLime,
              shadowOffset: { width: 0, height: 6 },
              shadowOpacity: 0.35,
              shadowRadius: 12,
              elevation: 6,
            }}
          >
            <Ionicons name="wallet-outline" size={22} color="#0b0b0c" />
            <Text style={{ color: '#0b0b0c', fontWeight: '900', fontSize: 16 }}>
              Login / Connect Wallet
            </Text>
            <Ionicons name="arrow-forward" size={18} color="#0b0b0c" />
          </TouchableOpacity>
        </View>

        {/* Public Exploration Bento Shell */}
        <View
          style={{
            backgroundColor: colors.surface,
            borderRadius: 26,
            padding: 14,
            borderWidth: 1,
            borderColor: colors.border,
            gap: 12,
            marginBottom: 22,
          }}
        >
          <Text
            style={{
              color: colors.textMuted,
              fontSize: 11,
              fontWeight: '800',
              textTransform: 'uppercase',
              letterSpacing: 0.8,
              paddingHorizontal: 6,
            }}
          >
            Public Verification Tools
          </Text>

          {/* Explore Public Ledger Card */}
          <TouchableOpacity
            onPress={() => {
              triggerLightHaptic();
              navigation.navigate('PublicLedger');
            }}
            activeOpacity={0.8}
            style={{
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderWidth: 1,
              padding: 16,
              borderRadius: 22,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flex: 1 }}>
              <View
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 16,
                  backgroundColor: colors.anchorDark,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="globe-outline" size={22} color={colors.accentLime} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 15 }}>
                  Explore Public Ledger
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12.5, marginTop: 2 }}>
                  Inspect transparent organizations live
                </Text>
              </View>
            </View>
            <View
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                backgroundColor: colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="chevron-forward" size={16} color={colors.textPrimary} />
            </View>
          </TouchableOpacity>

          {/* Verify a Transaction Card */}
          <TouchableOpacity
            onPress={() => {
              triggerLightHaptic();
              navigation.navigate('VerifyTransaction');
            }}
            activeOpacity={0.8}
            style={{
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderWidth: 1,
              padding: 16,
              borderRadius: 22,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flex: 1 }}>
              <View
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 16,
                  backgroundColor: colors.accentYellow,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="shield-checkmark-outline" size={22} color="#122020" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 15 }}>
                  Verify a Transaction
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12.5, marginTop: 2 }}>
                  Audit cryptographic on-chain receipts
                </Text>
              </View>
            </View>
            <View
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                backgroundColor: colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="chevron-forward" size={16} color={colors.textPrimary} />
            </View>
          </TouchableOpacity>
        </View>

        {/* Footer Telemetry & Links */}
        <View style={{ alignItems: 'center', marginTop: 'auto', gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Ionicons name="cube-outline" size={13} color={colors.textMuted} />
              <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' }}>
                Secured by Polygon
              </Text>
            </View>
            <Text style={{ color: colors.borderStrong }}>·</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Ionicons name="sparkles" size={12} color={colors.textMuted} />
              <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' }}>
                AI Insights
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <TouchableOpacity onPress={() => navigation.navigate('HelpFaq')}>
              <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
                Help & FAQs
              </Text>
            </TouchableOpacity>
            <Text style={{ color: colors.borderStrong }}>·</Text>
            <TouchableOpacity onPress={() => navigation.navigate('DataPrivacy')}>
              <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
                Data Privacy
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
