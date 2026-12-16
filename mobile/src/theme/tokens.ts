/**
 * tokens.ts
 *
 * Unified Overtake Design System semantic tokens for ChainBudget Mobile.
 * Synchronized 1:1 with Web (`frontend/src/app/globals.css` & `design-system/chainbudget/MASTER.md`):
 * - Light canvas `#ffffff` + soft cool-gray `#f0f0f0` shells + dark anchor `#122020` / `#0b0b0c`
 * - Full Overtake accents: Electric Lime `#9efc65`, Candy Pink `#ffbcfc`, Butter Yellow `#fde589`
 */

export type ThemeMode = 'system' | 'light' | 'dark';
export type ThemeType = 'light' | 'dark';

export interface ThemeColors {
  // Base backgrounds
  background: string;
  backgroundSecondary: string;
  surface: string;
  surfaceElevated: string;
  card: string;
  cardGlass: string;
  modalBackdrop: string;

  // Overtake signature anchor & accent tokens
  anchorDark: string;
  anchorDarkMuted: string;
  obsidian: string;
  accentLime: string;
  accentPink: string;
  accentYellow: string;

  // Text colors
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textInverse: string;

  // Brand & Accents
  primary: string;
  primaryHover: string;
  primaryMuted: string;
  accentFuchsia: string;
  accentPurple: string;
  accentCyan: string;
  accentBlue: string;

  // Borders & Dividers
  border: string;
  borderSubtle: string;
  borderStrong: string;
  borderFocus: string;

  // Status & Semantic feedback
  success: string;
  successBg: string;
  successBorder: string;
  error: string;
  errorBg: string;
  errorBorder: string;
  warning: string;
  warningBg: string;
  warningBorder: string;
  info: string;
  infoBg: string;
  infoBorder: string;

  // Form Controls
  inputBackground: string;
  inputBorder: string;
  inputPlaceholder: string;

  // Navigation & System Bars
  tabBarBackground: string;
  tabBarBorder: string;
  tabBarActive: string;
  tabBarInactive: string;
  headerBackground: string;
  headerText: string;
  statusBarStyle: 'light' | 'dark';

  // Skeletons
  skeletonFrom: string;
  skeletonTo: string;
}

export const darkTheme: ThemeColors = {
  // Base backgrounds (Overtake Obsidian & Forest-Slate)
  background: '#0b0b0c',
  backgroundSecondary: '#141516',
  surface: '#171718',
  surfaceElevated: '#1d1f20',
  card: '#171718',
  cardGlass: 'rgba(255, 255, 255, 0.05)',
  modalBackdrop: 'rgba(11, 11, 12, 0.84)',

  // Overtake signature anchor & accent tokens
  anchorDark: '#122020',
  anchorDarkMuted: '#1e2b2b',
  obsidian: '#0b0b0c',
  accentLime: '#9efc65',
  accentPink: '#ffbcfc',
  accentYellow: '#fde589',

  // Text colors (WCAG AA >= 4.5:1)
  textPrimary: '#ffffff',
  textSecondary: '#b7bcbc',
  textMuted: '#8b8f8f',
  textInverse: '#0b0b0c',

  // Brand & Accents
  primary: '#9efc65',
  primaryHover: '#b1ff80',
  primaryMuted: 'rgba(158, 252, 101, 0.14)',
  accentFuchsia: '#ffbcfc',
  accentPurple: '#ffbcfc',
  accentCyan: '#9efc65',
  accentBlue: '#fde589',

  // Borders & Dividers
  border: 'rgba(255, 255, 255, 0.10)',
  borderSubtle: 'rgba(255, 255, 255, 0.06)',
  borderStrong: 'rgba(255, 255, 255, 0.20)',
  borderFocus: '#9efc65',

  // Status & Semantic feedback
  success: '#9efc65',
  successBg: 'rgba(158, 252, 101, 0.12)',
  successBorder: 'rgba(158, 252, 101, 0.30)',
  error: '#f87171',
  errorBg: 'rgba(248, 113, 113, 0.12)',
  errorBorder: 'rgba(248, 113, 113, 0.30)',
  warning: '#fde589',
  warningBg: 'rgba(253, 229, 137, 0.12)',
  warningBorder: 'rgba(253, 229, 137, 0.30)',
  info: '#ffbcfc',
  infoBg: 'rgba(255, 188, 252, 0.12)',
  infoBorder: 'rgba(255, 188, 252, 0.28)',

  // Form Controls
  inputBackground: '#141516',
  inputBorder: 'rgba(255, 255, 255, 0.14)',
  inputPlaceholder: '#8b8f8f',

  // Navigation & System Bars
  tabBarBackground: '#0b0b0c',
  tabBarBorder: 'rgba(255, 255, 255, 0.10)',
  tabBarActive: '#9efc65',
  tabBarInactive: '#8b8f8f',
  headerBackground: '#0b0b0c',
  headerText: '#ffffff',
  statusBarStyle: 'light',

  // Skeletons
  skeletonFrom: '#171718',
  skeletonTo: '#252729',
};

export const lightTheme: ThemeColors = {
  // Base backgrounds (Overtake Crisp White + Cool Gray Shells)
  background: '#ffffff',
  backgroundSecondary: '#f0f0f0',
  surface: '#f0f0f0',
  surfaceElevated: '#f5f5f5',
  card: '#ffffff',
  cardGlass: 'rgba(11, 11, 12, 0.04)',
  modalBackdrop: 'rgba(11, 11, 12, 0.60)',

  // Overtake signature anchor & accent tokens
  anchorDark: '#122020',
  anchorDarkMuted: '#1e2b2b',
  obsidian: '#0b0b0c',
  accentLime: '#9efc65',
  accentPink: '#ffbcfc',
  accentYellow: '#fde589',

  // Text colors (WCAG AA >= 6.2:1 on #fff and #f0f0f0)
  textPrimary: '#0b0b0c',
  textSecondary: '#525656',
  textMuted: '#6a6e6e',
  textInverse: '#ffffff',

  // Brand & Accents
  primary: '#0b0b0c',
  primaryHover: '#1e2b2b',
  primaryMuted: 'rgba(11, 11, 12, 0.08)',
  accentFuchsia: '#ffbcfc',
  accentPurple: '#ffbcfc',
  accentCyan: '#122020',
  accentBlue: '#fde589',

  // Borders & Dividers
  border: 'rgba(11, 11, 12, 0.10)',
  borderSubtle: 'rgba(11, 11, 12, 0.06)',
  borderStrong: 'rgba(11, 11, 12, 0.20)',
  borderFocus: '#0b0b0c',

  // Status & Semantic feedback
  success: '#15803d',
  successBg: 'rgba(158, 252, 101, 0.28)',
  successBorder: 'rgba(21, 128, 61, 0.25)',
  error: '#dc2626',
  errorBg: 'rgba(220, 38, 38, 0.08)',
  errorBorder: 'rgba(220, 38, 38, 0.24)',
  warning: '#b45309',
  warningBg: 'rgba(253, 229, 137, 0.45)',
  warningBorder: 'rgba(180, 83, 9, 0.25)',
  info: '#122020',
  infoBg: 'rgba(255, 188, 252, 0.35)',
  infoBorder: 'rgba(18, 32, 32, 0.18)',

  // Form Controls (Overtake white pill inputs inside #f0f0f0 containers)
  inputBackground: '#ffffff',
  inputBorder: 'rgba(11, 11, 12, 0.14)',
  inputPlaceholder: '#6a6e6e',

  // Navigation & System Bars
  tabBarBackground: '#ffffff',
  tabBarBorder: 'rgba(11, 11, 12, 0.08)',
  tabBarActive: '#0b0b0c',
  tabBarInactive: '#6a6e6e',
  headerBackground: '#ffffff',
  headerText: '#0b0b0c',
  statusBarStyle: 'dark',

  // Skeletons
  skeletonFrom: '#f0f0f0',
  skeletonTo: '#e2e4e4',
};
