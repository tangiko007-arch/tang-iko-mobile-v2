/**
 * useColors — returns the active colour palette including `radius`.
 *
 * Delegates to ThemeContext, which resolves the stored user preference
 * (dark / light / system / deafblind) and the device's appearance setting
 * when "Follow System" is chosen.
 *
 * Usage:
 *   const colors = useColors();
 *   <View style={{ backgroundColor: colors.background }} />
 */
import { useTheme } from '@/context/ThemeContext';

export function useColors() {
  return useTheme().colors;
}
