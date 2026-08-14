/**
 * TangIKO brand color palette — locked design tokens.
 * Do not change these values without explicit brand approval.
 *
 * The app is always dark-themed; both light and dark keys use
 * the same dark palette so useColors() always returns brand colors.
 */

const tangikoPalette = {
  // Brand
  primary: '#008A44',        // brandGreen
  accent: '#F36F21',         // brandOrange

  // Surfaces
  background: '#0F172A',     // bgDark
  surface: '#1E293B',        // surfaceDark
  surfaceElevated: '#243347',

  // Text
  text: '#FFFFFF',           // textWhite
  textMuted: '#94A3B8',      // textMuted

  // Semantic aliases (required by useColors hook contract)
  foreground: '#FFFFFF',
  card: '#1E293B',
  cardForeground: '#FFFFFF',
  primaryForeground: '#FFFFFF',
  secondary: '#1E293B',
  secondaryForeground: '#FFFFFF',
  muted: '#243347',
  mutedForeground: '#94A3B8',
  accentForeground: '#FFFFFF',
  tint: '#008A44',
  destructive: '#EF4444',
  destructiveForeground: '#FFFFFF',
  border: '#2D3F55',
  input: '#243347',
};

const colors = {
  light: tangikoPalette,
  dark: tangikoPalette,
  radius: 12,
};

export default colors;

// Named exports for direct use
export const BRAND_GREEN = '#008A44';
export const BRAND_ORANGE = '#F36F21';
export const BG_DARK = '#0F172A';
export const SURFACE_DARK = '#1E293B';
export const TEXT_WHITE = '#FFFFFF';
export const TEXT_MUTED = '#94A3B8';
