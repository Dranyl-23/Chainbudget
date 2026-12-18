/**
 * notifications.ts
 *
 * Push notification registration and handling for ChainBudget Mobile.
 *
 * Uses expo-notifications to:
 *   1. Request push permission from the OS (iOS requires explicit permission).
 *   2. Fetch an Expo Push Token (device-specific token used to send pushes).
 *   3. Register the token with the backend (POST /api/users/push-token).
 *   4. Configure how notifications are displayed when the app is in the foreground.
 *
 * The notification response handler (tap-to-navigate) is wired in App.tsx
 * using addNotificationResponseReceivedListener.
 *
 * Backend integration:
 *   The backend stores push tokens on the User model and uses the Expo Push API
 *   (https://exp.host/--/api/v2/push/send) to deliver push notifications.
 */

import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { AppState, Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { isRunningInExpoGo } from 'expo';
import api from './api';

// ── Expo Go guard ─────────────────────────────────────────────────────────────
// Remote push notifications and notification channels were removed from Expo Go in SDK 53+.
// All push code is silently skipped when running in Expo Go so the app
// doesn't generate console errors during development.
// In a development build (npx expo run:android / run:ios) or production
// binary, IS_EXPO_GO is false and push notifications work fully.
export const IS_EXPO_GO =
  isRunningInExpoGo() ||
  (Constants as any).appOwnership === 'expo' ||
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

// ── Active Chat Room Suppression & Token Registration State ───────────────────
let activeChatOrgId: string | null = null;
let lastRegisteredToken: string | null = null;
let registerInFlight: Promise<string | null> | null = null;

/** Track which organization's chat screen is actively open in the foreground. */
export function setActiveChatOrgId(orgId: string | null) {
  activeChatOrgId = orgId ? String(orgId) : null;
}

/** True if this app session has already registered an Expo push token with the backend. */
export function hasRegisteredPushToken(): boolean {
  return Boolean(lastRegisteredToken);
}

// ── Foreground notification behavior ──────────────────────────────────────────
// Show heads-up banner, sound, and status bar entry even in the foreground,
// suppressing ONLY chat popups for the exact organization chat currently open on screen.
if (!IS_EXPO_GO) {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const data = (notification.request.content.data || {}) as Record<string, unknown>;
        const isViewingSameChat =
          AppState.currentState === 'active' &&
          data.screen === 'OrgChat' &&
          Boolean(activeChatOrgId) &&
          String(data.orgId || '') === activeChatOrgId;

        if (isViewingSameChat) {
          return {
            shouldShowAlert: false,
            shouldPlaySound: false,
            shouldSetBadge: false,
            shouldShowBanner: false,
            shouldShowList: false,
          };
        }

        return {
          shouldShowAlert: true,
          shouldPlaySound: true,
          shouldSetBadge: true,
          shouldShowBanner: true,
          shouldShowList: true,
        };
      },
    });
  } catch (err) {
    console.warn('[Notifications] setNotificationHandler skipped:', err);
  }
}

// ── Android notification channels ─────────────────────────────────────────────
// Required on Android 8+ (API 26+). Every channelId dispatched by the backend MUST
// exist here with MAX importance + sound + vibration so heads-up pop-ups appear.
export async function setupAndroidNotificationChannel() {
  // No-op in Expo Go — channel setup is only supported in dev/production builds
  if (IS_EXPO_GO) return;

  if (Platform.OS === 'android') {
    const baseChannelConfig = {
      importance: Notifications.AndroidImportance.MAX,
      sound: 'default' as const,
      enableVibrate: true,
      enableLights: true,
      showBadge: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    };

    try {
      await Promise.all([
        Notifications.setNotificationChannelAsync('default', {
          ...baseChannelConfig,
          name: 'General Alerts',
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#9efc65',
        }),
        Notifications.setNotificationChannelAsync('chainbudget-default', {
          ...baseChannelConfig,
          name: 'ChainBudget Alerts',
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#9efc65',
          description: 'General organization transactions and workspace updates',
        }),
        Notifications.setNotificationChannelAsync('chainbudget-approvals', {
          ...baseChannelConfig,
          name: 'Approval Requests',
          vibrationPattern: [0, 500, 200, 500],
          lightColor: '#9efc65',
          description: 'High-priority notifications for pending transaction approvals and fund requests',
        }),
        Notifications.setNotificationChannelAsync('chainbudget-dao', {
          ...baseChannelConfig,
          name: 'DAO Governance & Voting',
          vibrationPattern: [0, 400, 200, 400],
          lightColor: '#ffbcfc',
          description: 'Alerts for new DAO proposals, voting rounds, and executions',
        }),
        Notifications.setNotificationChannelAsync('chainbudget-chat', {
          ...baseChannelConfig,
          name: 'Organization Chat Messages',
          vibrationPattern: [0, 250, 150, 250],
          lightColor: '#fde589',
          description: 'Real-time organization chat messages and mentions',
        }),
        Notifications.setNotificationChannelAsync('chainbudget-system', {
          ...baseChannelConfig,
          name: 'Organization Verification & Security',
          vibrationPattern: [0, 300, 200, 300],
          lightColor: '#9efc65',
          description: 'Organization verification decisions and security notices',
        }),
      ]);
    } catch (err) {
      console.warn('[Notifications] setupAndroidNotificationChannel skipped or not supported:', err);
    }
  }
}

/**
 * registerForPushNotifications
 *
 * Requests notification permission, fetches the Expo push token, and registers
 * it with the ChainBudget backend. Safe to call on login, session restore,
 * Settings permission enable, and foreground resume — deduplicated in flight.
 */
export async function registerForPushNotifications(options?: {
  /** When true, avoids showing the OS permission dialog (used on silent foreground retries). */
  silentIfUndetermined?: boolean;
}): Promise<string | null> {
  if (IS_EXPO_GO) {
    console.log('[Notifications] Skipping push registration in Expo Go — use a dev/production build.');
    return null;
  }

  if (!Device.isDevice) {
    console.log('[Notifications] Push tokens are not available on simulator/emulator.');
    return null;
  }

  if (registerInFlight) {
    return registerInFlight;
  }

  registerInFlight = (async () => {
    await setupAndroidNotificationChannel();

    // Check / request permission (iOS and Android 13+ require runtime permission)
    const existingSettings = (await Notifications.getPermissionsAsync()) as any;
    const existingStatus = existingSettings.status || (existingSettings.granted ? 'granted' : 'denied');
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      if (options?.silentIfUndetermined) {
        return null;
      }
      const requestedSettings = (await Notifications.requestPermissionsAsync()) as any;
      finalStatus = requestedSettings.status || (requestedSettings.granted ? 'granted' : 'denied');
    }

    if (finalStatus !== 'granted') {
      console.log('[Notifications] Push notification permission not granted:', finalStatus);
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ||
      Constants.easConfig?.projectId ||
      '85dd7732-5fd7-438e-8e34-6d2246d7426a';

    // Retry once on transient network / FCM init hiccup
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
        const expoPushToken = tokenData.data;

        await api.post('/users/push-token', {
          token: expoPushToken,
          platform: Platform.OS,
        });

        lastRegisteredToken = expoPushToken;
        console.log('[Notifications] Push token registered:', expoPushToken);
        return expoPushToken;
      } catch (err: any) {
        console.warn(
          `[Notifications] Push token registration attempt ${attempt} failed:`,
          err?.response?.data?.error || err?.message || err
        );
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 2500));
        }
      }
    }
    return null;
  })().finally(() => {
    registerInFlight = null;
  });

  return registerInFlight;
}

/**
 * Detach this device's push token from the current user on logout so another user
 * or logged-out device does not continue receiving alerts.
 */
export async function unregisterPushToken(): Promise<void> {
  const tokenToRemove = lastRegisteredToken;
  lastRegisteredToken = null;
  if (!tokenToRemove || IS_EXPO_GO) return;
  try {
    await api.delete('/users/push-token', { data: { token: tokenToRemove } });
  } catch (err: any) {
    console.warn('[Notifications] Failed to unregister push token:', err?.message || err);
  }
}
