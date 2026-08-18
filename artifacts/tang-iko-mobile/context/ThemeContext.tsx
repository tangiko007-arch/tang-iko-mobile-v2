/**
 * ThemeContext.tsx
 *
 * Provides the active colour palette and theme controls to the whole app.
 *
 * Themes
 * ──────
 * dark      — default TangIKO brand dark palette
 * light     — #F8FAFC / #0F172A light palette
 * system    — resolved against device preference at runtime
 * deafblind — pitch-black / FFFF00 high-contrast; min touch target 56 pt
 *
 * Persistence
 * ───────────
 * The chosen theme is saved / loaded via services/authStorage
 * using the same SecureStore → AsyncStorage adapter used for sessions.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useColorScheme } from 'react-native';
import {
  ColorTokens,
  DisplayTheme,
  MIN_TOUCH_TARGET,
  THEME_PALETTES,
} from '@/constants/colors';
import { getDisplayTheme, saveDisplayTheme } from '@/services/authStorage';

// ─── Context shape ────────────────────────────────────────────────────────────

export interface ThemeContextValue {
  /** The stored preference (may be 'system') */
  theme: DisplayTheme;
  /** The palette actually in use (never 'system') */
  resolvedTheme: Exclude<DisplayTheme, 'system'>;
  setTheme: (t: DisplayTheme) => Promise<void>;
  colors: ColorTokens & { radius: number };
  /** Minimum interactive touch-target size in points */
  minTouchTarget: number;
  /** True when the deafblind high-contrast palette is active */
  isHighContrast: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// ─── Provider ─────────────────────────────────────────────────────────────────

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme                = useColorScheme();   // 'light' | 'dark' | null
  const [theme, setThemeState]      = useState<DisplayTheme>('system');
  const [ready, setReady]           = useState(false);

  // Load persisted preference once on mount
  useEffect(() => {
    getDisplayTheme()
      .then((saved) => { setThemeState(saved); })
      .finally(() => { setReady(true); });
  }, []);

  // Resolve 'system' → concrete palette key
  const resolvedTheme = useMemo<Exclude<DisplayTheme, 'system'>>(() => {
    if (theme === 'system') {
      return systemScheme === 'light' ? 'light' : 'dark';
    }
    return theme as Exclude<DisplayTheme, 'system'>;
  }, [theme, systemScheme]);

  const colors = useMemo(
    () => ({ ...THEME_PALETTES[resolvedTheme], radius: 12 }),
    [resolvedTheme]
  );

  const setTheme = useCallback(async (t: DisplayTheme) => {
    setThemeState(t);
    await saveDisplayTheme(t);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      resolvedTheme,
      setTheme,
      colors,
      minTouchTarget: MIN_TOUCH_TARGET[resolvedTheme],
      isHighContrast: resolvedTheme === 'deafblind',
    }),
    [theme, resolvedTheme, setTheme, colors]
  );

  // Avoid rendering children with wrong palette before storage loads
  if (!ready) return null;

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// ─── Hooks ────────────────────────────────────────────────────────────────────

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme() must be called inside <ThemeProvider>');
  return ctx;
}
