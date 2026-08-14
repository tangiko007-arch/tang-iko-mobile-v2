/**
 * TangIKO brand color palette — locked design tokens.
 * Do not change BRAND_GREEN / BRAND_ORANGE without brand approval.
 *
 * Four display themes:
 *   dark        — default; bgDark backdrop, white text
 *   light       — #F8FAFC backdrop, #0F172A text
 *   system      — resolved at runtime from the device preference
 *   deafblind   — pitch-black backdrop, FFFF00 high-vis yellow, ≥56 pt touch targets
 */

// ─── Theme type ────────────────────────────────────────────────────────────────

export type DisplayTheme = 'dark' | 'light' | 'system' | 'deafblind';

// ─── Token shape ──────────────────────────────────────────────────────────────

export interface ColorTokens {
  // Brand
  primary: string;
  accent: string;
  // Surfaces
  background: string;
  surface: string;
  surfaceElevated: string;
  // Text
  text: string;
  textMuted: string;
  // Semantic aliases (required by components)
  foreground: string;
  card: string;
  cardForeground: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accentForeground: string;
  tint: string;
  destructive: string;
  destructiveForeground: string;
  border: string;
  input: string;
}

// ─── Palettes ─────────────────────────────────────────────────────────────────

export const DARK_PALETTE: ColorTokens = {
  primary:              '#008A44',   // brandGreen — locked
  accent:               '#F36F21',   // brandOrange — locked
  background:           '#0F172A',
  surface:              '#1E293B',
  surfaceElevated:      '#243347',
  text:                 '#FFFFFF',
  textMuted:            '#94A3B8',
  foreground:           '#FFFFFF',
  card:                 '#1E293B',
  cardForeground:       '#FFFFFF',
  primaryForeground:    '#FFFFFF',
  secondary:            '#1E293B',
  secondaryForeground:  '#FFFFFF',
  muted:                '#243347',
  mutedForeground:      '#94A3B8',
  accentForeground:     '#FFFFFF',
  tint:                 '#008A44',
  destructive:          '#EF4444',
  destructiveForeground:'#FFFFFF',
  border:               '#2D3F55',
  input:                '#243347',
};

export const LIGHT_PALETTE: ColorTokens = {
  primary:              '#008A44',   // brandGreen — locked
  accent:               '#F36F21',   // brandOrange — locked
  background:           '#F8FAFC',
  surface:              '#FFFFFF',
  surfaceElevated:      '#F1F5F9',
  text:                 '#0F172A',
  textMuted:            '#64748B',
  foreground:           '#0F172A',
  card:                 '#FFFFFF',
  cardForeground:       '#0F172A',
  primaryForeground:    '#FFFFFF',
  secondary:            '#F1F5F9',
  secondaryForeground:  '#0F172A',
  muted:                '#F1F5F9',
  mutedForeground:      '#64748B',
  accentForeground:     '#FFFFFF',
  tint:                 '#008A44',
  destructive:          '#DC2626',
  destructiveForeground:'#FFFFFF',
  border:               '#E2E8F0',
  input:                '#F1F5F9',
};

/**
 * DeafBlind High-Contrast palette
 *
 * Designed for users who rely on both Braille and high-visibility displays.
 * Overrides brand colours intentionally: WCAG AAA contrast (yellow-on-black
 * achieves 19.1:1) takes precedence over brand colour consistency.
 * Minimum touch target in this mode: 56 × 56 pt.
 */
export const DEAFBLIND_PALETTE: ColorTokens = {
  primary:              '#00FF41',   // high-vis green; replaces brandGreen for actions
  accent:               '#FF8800',   // high-vis amber
  background:           '#000000',
  surface:              '#111111',
  surfaceElevated:      '#1A1A1A',
  text:                 '#FFFF00',
  textMuted:            '#CCCC00',
  foreground:           '#FFFF00',
  card:                 '#111111',
  cardForeground:       '#FFFF00',
  primaryForeground:    '#000000',
  secondary:            '#1A1A00',
  secondaryForeground:  '#FFFF00',
  muted:                '#1A1A00',
  mutedForeground:      '#CCCC00',
  accentForeground:     '#000000',
  tint:                 '#00FF41',
  destructive:          '#FF0000',
  destructiveForeground:'#FFFFFF',
  border:               '#FFFF00',
  input:                '#1A1A00',
};

// ─── Palette map (resolves 'system' externally in ThemeContext) ───────────────

export const THEME_PALETTES: Record<Exclude<DisplayTheme, 'system'>, ColorTokens> = {
  dark:      DARK_PALETTE,
  light:     LIGHT_PALETTE,
  deafblind: DEAFBLIND_PALETTE,
};

// Minimum touch target (pt) per resolved theme
export const MIN_TOUCH_TARGET: Record<Exclude<DisplayTheme, 'system'>, number> = {
  dark:      44,
  light:     44,
  deafblind: 56,
};

// ─── Backward-compat default export ──────────────────────────────────────────
//
// Legacy code that imported `colors.light` / `colors.dark` continues to work.
// Both keys intentionally return the dark palette so the brand is unchanged.
const colors = { light: DARK_PALETTE, dark: DARK_PALETTE, radius: 12 };
export default colors;

// Named exports for direct use
export const BRAND_GREEN  = '#008A44';
export const BRAND_ORANGE = '#F36F21';
export const BG_DARK      = '#0F172A';
export const SURFACE_DARK = '#1E293B';
export const TEXT_WHITE   = '#FFFFFF';
export const TEXT_MUTED   = '#94A3B8';
