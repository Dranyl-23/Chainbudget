import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  Image,
  Animated,
  Easing,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';

interface SplashScreenProps {
  onFinish: () => void;
  /** True once fonts and initial auth restore have settled so splash can dismiss without artificial wait. */
  isReady?: boolean;
}

const STATUS_MESSAGES = [
  'Connecting to Polygon Amoy network...',
  'Verifying zero-knowledge vault...',
  'Synchronizing decentralized ledger...',
  'Workspace ready',
];

const MIN_BRAND_REVEAL_MS = 750;

export default function SplashScreen({ onFinish, isReady = false }: SplashScreenProps) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  // Dynamic cycling micro-status
  const [statusIndex, setStatusIndex] = useState(0);
  const [minRevealDone, setMinRevealDone] = useState(false);
  const exitingRef = useRef(false);
  const onFinishRef = useRef(onFinish);
  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  // ── Animation Controllers ──
  const logoOpacity = useRef(new Animated.Value(0)).current;
  const logoScale = useRef(new Animated.Value(0.85)).current;
  const shimmerAnim = useRef(new Animated.Value(-1)).current;

  const contentFade = useRef(new Animated.Value(0)).current;
  const contentTranslateY = useRef(new Animated.Value(16)).current;

  const progressAnim = useRef(new Animated.Value(0.15)).current;
  const statusFade = useRef(new Animated.Value(1)).current;
  const containerFade = useRef(new Animated.Value(1)).current;
  const exitScale = useRef(new Animated.Value(1)).current;

  const triggerExit = useRef(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setStatusIndex(3);
    Animated.timing(progressAnim, {
      toValue: 1.0,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start(() => {
      Animated.parallel([
        Animated.timing(exitScale, {
          toValue: 1.05,
          duration: 240,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(containerFade, {
          toValue: 0,
          duration: 240,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start(() => {
        onFinishRef.current();
      });
    });
  }).current;

  useEffect(() => {
    // 1. Periodic Specular Shimmer Ray across 3D metallic wallet
    const shimmerLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(400),
        Animated.timing(shimmerAnim, {
          toValue: 1,
          duration: 1100,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(shimmerAnim, {
          toValue: -1,
          duration: 0,
          useNativeDriver: true,
        }),
        Animated.delay(1000),
      ])
    );
    shimmerLoop.start();

    // ── STAGE 1: Crisp Entrance ──
    Animated.parallel([
      Animated.timing(logoOpacity, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(logoScale, {
        toValue: 1,
        friction: 7,
        tension: 65,
        useNativeDriver: true,
      }),
      Animated.timing(contentFade, {
        toValue: 1,
        duration: 450,
        delay: 120,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(contentTranslateY, {
        toValue: 0,
        duration: 450,
        delay: 120,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(progressAnim, {
        toValue: 0.65,
        duration: 650,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
    ]).start();

    const tMin = setTimeout(() => {
      setMinRevealDone(true);
    }, MIN_BRAND_REVEAL_MS);

    // Slow-network micro-status updates (only seen if auth/fonts take longer than 1s)
    const t1 = setTimeout(() => {
      if (exitingRef.current) return;
      setStatusIndex(1);
      Animated.timing(progressAnim, {
        toValue: 0.82,
        duration: 500,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    }, 1100);

    const t2 = setTimeout(() => {
      if (exitingRef.current) return;
      setStatusIndex(2);
      Animated.timing(progressAnim, {
        toValue: 0.92,
        duration: 500,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    }, 2000);

    // Safety cap in case isReady is omitted
    const tFallback = setTimeout(() => {
      triggerExit();
    }, 3500);

    return () => {
      shimmerLoop.stop();
      clearTimeout(tMin);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(tFallback);
    };
  }, [triggerExit]);

  // Dismiss smoothly as soon as both minimum brand reveal and app readiness complete
  useEffect(() => {
    if (isReady && minRevealDone) {
      triggerExit();
    }
  }, [isReady, minRevealDone, triggerExit]);

  return (
    <Animated.View 
      onTouchEnd={onFinish}
      style={[styles.container, { opacity: containerFade, paddingTop: insets.top }]}
    >
      {/* ── ATMOSPHERIC BACKGROUND ── */}
      <View style={StyleSheet.absoluteFill}>
        <LinearGradient
          colors={['#122020', '#0e1717', '#0b0b0c']}
          style={StyleSheet.absoluteFill}
          locations={[0, 0.5, 1]}
        />

        {/* Subtle Blockchain Network Abstract Background */}
        <Image
          source={require('../../assets/Blocks.png')}
          style={{
            position: 'absolute',
            top: -screenWidth * 0.15,
            right: -screenWidth * 0.3,
            width: screenWidth * 1.15,
            height: screenWidth * 1.15,
            opacity: 0.05,
          }}
          resizeMode="contain"
        />
        <Image
          source={require('../../assets/Blocks.png')}
          style={{
            position: 'absolute',
            bottom: -screenWidth * 0.15,
            left: -screenWidth * 0.35,
            width: screenWidth * 1.05,
            height: screenWidth * 1.05,
            opacity: 0.04,
          }}
          resizeMode="contain"
        />
      </View>

      {/* ── MAIN HERO & CONTENT ── */}
      <View style={styles.contentContainer}>
        <Animated.View
          style={[
            styles.heroSection,
            {
              transform: [{ scale: exitScale }],
            },
          ]}
        >
          {/* ── 3D FLOATING WALLET CONTAINER ── */}
          <View style={styles.heroWrapper}>
            {/* Static 3D Wallet Logo */}
            <Animated.View
              style={[
                styles.logoContainer,
                {
                  opacity: logoOpacity,
                  transform: [{ scale: logoScale }],
                },
              ]}
            >
              <Image
                source={require('../../assets/3D-Chainbudget.png')}
                style={styles.logo}
                resizeMode="contain"
              />

              {/* Specular Light-Ray Shimmer */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.shimmerSweep,
                  {
                    transform: [
                      {
                        translateX: shimmerAnim.interpolate({
                          inputRange: [-1, 1],
                          outputRange: [-140, 140],
                        }),
                      },
                      { rotate: '25deg' },
                    ],
                  },
                ]}
              >
                <LinearGradient
                  colors={['transparent', 'rgba(255, 255, 255, 0.65)', 'transparent']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
            </Animated.View>
          </View>

          {/* ── BRANDING & TYPOGRAPHY ── */}
          <Animated.View
            style={[
              styles.brandingContainer,
              {
                opacity: contentFade,
                transform: [{ translateY: contentTranslateY }],
              },
            ]}
          >
            <Text style={styles.titleText}>
              <Text style={{ color: '#ffffff' }}>Chain</Text>
              <Text style={{ color: '#9efc65' }}>Budget</Text>
            </Text>

            {/* Overtake Protocol Tagline Pill */}
            <View style={styles.taglinePill}>
              <View style={styles.livePulseDot} />
              <Text style={styles.subtitleText}>ON-CHAIN TREASURY PROTOCOL</Text>
            </View>
          </Animated.View>
        </Animated.View>

        {/* ── OVERTAKE ACCENT LOADER ── */}
        <Animated.View
          style={[
            styles.loaderSection,
            {
              opacity: contentFade,
              transform: [{ translateY: contentTranslateY }],
            },
          ]}
        >
          {/* Ambient Progress Track */}
          <View style={styles.progressTrack}>
            <Animated.View
              style={[
                styles.progressBar,
                {
                  width: progressAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: ['0%', '100%'],
                  }),
                },
              ]}
            >
              <LinearGradient
                colors={['#9efc65', '#fde589', '#ffbcfc']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          </View>

          {/* Micro-Status Telemetry Text */}
          <Animated.View style={{ opacity: statusFade, alignItems: 'center', marginTop: 12 }}>
            <Text style={styles.statusText}>
              {STATUS_MESSAGES[statusIndex]}
            </Text>
          </Animated.View>
        </Animated.View>
      </View>

      {/* ── MINIMALIST SECURITY FOOTER ── */}
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 22) }]}>
        <View style={styles.footerInner}>
          <Ionicons name="shield-checkmark" size={13} color="#9efc65" style={{ opacity: 0.95 }} />
          <Text style={styles.footerText}>SECURED BY POLYGON</Text>
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0b0b0c',
  },
  topAmbientMesh: {
    position: 'absolute',
    top: '12%',
    left: '15%',
    width: 320,
    height: 320,
    borderRadius: 160,
    backgroundColor: 'rgba(158, 252, 101, 0.06)',
  },
  bottomAmbientMesh: {
    position: 'absolute',
    bottom: '15%',
    right: '10%',
    width: 340,
    height: 340,
    borderRadius: 170,
    backgroundColor: 'rgba(255, 188, 252, 0.05)',
  },
  contentContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  heroSection: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  heroWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 26,
    position: 'relative',
    height: 155,
    width: 155,
  },
  logoContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    overflow: 'hidden',
    borderRadius: 40,
  },
  logo: {
    width: 148,
    height: 148,
  },
  shimmerSweep: {
    position: 'absolute',
    top: -20,
    left: -20,
    width: 50,
    height: 200,
    zIndex: 15,
  },
  brandingContainer: {
    alignItems: 'center',
    marginBottom: 36,
  },
  titleText: {
    fontSize: 44,
    fontWeight: '900',
    letterSpacing: -1,
    marginBottom: 8,
  },
  taglinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(158, 252, 101, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(158, 252, 101, 0.28)',
  },
  livePulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#9efc65',
    marginRight: 8,
  },
  subtitleText: {
    fontSize: 10.5,
    color: '#9efc65',
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  loaderSection: {
    width: '100%',
    maxWidth: 260,
    alignItems: 'center',
  },
  progressTrack: {
    width: '100%',
    height: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressBar: {
    height: '100%',
    borderRadius: 3,
    overflow: 'hidden',
  },
  statusText: {
    color: 'rgba(255, 255, 255, 0.55)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.3,
    textAlign: 'center',
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  footerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(158, 252, 101, 0.20)',
  },
  footerText: {
    color: 'rgba(255, 255, 255, 0.65)',
    fontSize: 10,
    letterSpacing: 1.3,
    marginLeft: 6,
    fontWeight: '800',
  },
});
