/**
 * app/(tabs)/settings.tsx
 *
 * Display & Accessibility settings screen.
 *
 * Lets users choose between four display modes:
 *   • Follow System (default — matches device appearance setting)
 *   • Dark Mode
 *   • Light Mode
 *   • DeafBlind High-Contrast (#000 + FFFF00 + ≥ 56 pt targets)
 *
 * The chosen theme is persisted via services/authStorage and applied
 * immediately across the whole app through ThemeContext.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useTheme } from '@/context/ThemeContext';
import type { DisplayTheme } from '@/constants/colors';
import {
  getRingtoneSoundEnabled,
  setRingtoneSoundEnabled as saveRingtoneSoundEnabled,
} from '@/services/authStorage';

// ─── Theme option definitions ─────────────────────────────────────────────────

interface ThemeOption {
  id:          DisplayTheme;
  label:       string;
  description: string;
  icon:        React.ComponentProps<typeof Feather>['name'];
  preview: {
    bg:   string;
    text: string;
    tag:  string;
  };
}

const THEME_OPTIONS: ThemeOption[] = [
  {
    id:          'system',
    label:       'Follow System',
    description: "Automatically matches your device's appearance setting.",
    icon:        'smartphone',
    preview: { bg: '#1E293B', text: '#94A3B8', tag: 'Default' },
  },
  {
    id:          'dark',
    label:       'Dark Mode',
    description: 'Default TangIKO experience — deep navy background, white text.',
    icon:        'moon',
    preview: { bg: '#0F172A', text: '#FFFFFF', tag: '' },
  },
  {
    id:          'light',
    label:       'Light Mode',
    description: '#F8FAFC background with #0F172A text for bright environments.',
    icon:        'sun',
    preview: { bg: '#F8FAFC', text: '#0F172A', tag: '' },
  },
  {
    id:          'deafblind',
    label:       'DeafBlind High-Contrast',
    description:
      'Pitch-black background with high-visibility yellow (#FFFF00) text. ' +
      'Touch targets enlarged to ≥ 56 pt. Optimised for Braille display users.',
    icon:        'eye',
    preview: { bg: '#000000', text: '#FFFF00', tag: 'High-Contrast' },
  },
];

// ─── Theme option row ─────────────────────────────────────────────────────────

function ThemeOptionRow({
  option,
  selected,
  minTouchTarget,
  onSelect,
}: {
  option:         ThemeOption;
  selected:       boolean;
  minTouchTarget: number;
  onSelect:       (id: DisplayTheme) => void;
}) {
  const { colors, isHighContrast } = useTheme();
  const isDeafblind = option.id === 'deafblind';

  return (
    <Pressable
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onSelect(option.id);
        if (option.id === 'deafblind') {
          AccessibilityInfo.announceForAccessibility(
            'DeafBlind High-Contrast mode activated. Touch targets enlarged.'
          );
        }
      }}
      accessible
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={option.label}
      accessibilityHint={option.description}
      style={({ pressed }) => [
        styles.optionRow,
        {
          backgroundColor: selected
            ? colors.primary + (isHighContrast ? 'FF' : '15')
            : colors.surface,
          borderColor: selected ? colors.primary : colors.border,
          opacity: pressed ? 0.85 : 1,
          minHeight: minTouchTarget,
        },
        isDeafblind && styles.optionRowDeafblind,
      ]}
    >
      {/* Colour preview swatch */}
      <View
        style={[
          styles.swatch,
          {
            backgroundColor: option.preview.bg,
            borderColor:     isHighContrast ? '#FFFF00' : colors.border,
            width:           minTouchTarget - 8,
            height:          minTouchTarget - 8,
          },
        ]}
      >
        <Text style={[styles.swatchText, { color: option.preview.text }]}>Aa</Text>
        {option.preview.tag !== '' && (
          <View style={styles.swatchBadge}>
            <Text style={styles.swatchBadgeText} numberOfLines={1}>
              {option.preview.tag}
            </Text>
          </View>
        )}
      </View>

      {/* Label + description */}
      <View style={styles.optionText}>
        <View style={styles.optionLabelRow}>
          <Feather
            name={option.icon}
            size={isHighContrast ? 20 : 16}
            color={selected ? colors.primary : colors.textMuted}
          />
          <Text
            style={[
              styles.optionLabel,
              {
                color:    selected ? colors.primary : colors.text,
                fontSize: isHighContrast ? 18 : 15,
              },
            ]}
          >
            {option.label}
          </Text>
        </View>
        <Text
          style={[
            styles.optionDesc,
            { color: colors.textMuted, fontSize: isHighContrast ? 14 : 12 },
          ]}
        >
          {option.description}
        </Text>
      </View>

      {/* Selected checkmark */}
      <View
        style={[
          styles.radioOuter,
          {
            borderColor:     selected ? colors.primary : colors.border,
            width:           isHighContrast ? 28 : 22,
            height:          isHighContrast ? 28 : 22,
            borderRadius:    isHighContrast ? 14 : 11,
          },
        ]}
      >
        {selected && (
          <View
            style={[
              styles.radioInner,
              {
                backgroundColor: colors.primary,
                width:           isHighContrast ? 16 : 12,
                height:          isHighContrast ? 16 : 12,
                borderRadius:    isHighContrast ? 8 : 6,
              },
            ]}
          />
        )}
      </View>
    </Pressable>
  );
}

// ─── Accessibility info card ──────────────────────────────────────────────────

function A11yInfoCard({
  icon,
  title,
  body,
}: {
  icon:  React.ComponentProps<typeof Feather>['name'];
  title: string;
  body:  string;
}) {
  const { colors, isHighContrast } = useTheme();
  return (
    <View
      style={[
        styles.infoCard,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${title}. ${body}`}
    >
      <Feather name={icon} size={isHighContrast ? 22 : 18} color={colors.primary} />
      <View style={styles.infoCardText}>
        <Text style={[styles.infoCardTitle, { color: colors.text, fontSize: isHighContrast ? 16 : 13 }]}>
          {title}
        </Text>
        <Text style={[styles.infoCardBody, { color: colors.textMuted, fontSize: isHighContrast ? 14 : 12 }]}>
          {body}
        </Text>
      </View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function SettingsScreen() {
  const { theme, setTheme, colors, minTouchTarget, isHighContrast } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  // ── Ringtone sound preference ──────────────────────────────────────────────
  const [ringtoneSoundEnabled, setRingtoneSoundEnabledState] = useState(true);

  useEffect(() => {
    getRingtoneSoundEnabled().then(setRingtoneSoundEnabledState);
  }, []);

  const handleRingtoneToggle = useCallback((val: boolean) => {
    setRingtoneSoundEnabledState(val);
    saveRingtoneSoundEnabled(val).catch(() => {});
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <StatusBar
        barStyle={colors.background === '#F8FAFC' ? 'dark-content' : 'light-content'}
        backgroundColor={colors.background}
      />

      {/* Header */}
      <SafeAreaView>
        <View style={[styles.header, { paddingTop: topPad + 4, borderBottomColor: colors.border }]}>
          <Feather
            name="sliders"
            size={isHighContrast ? 26 : 22}
            color={colors.primary}
          />
          <Text style={[styles.headerTitle, { color: colors.text, fontSize: isHighContrast ? 22 : 18 }]}>
            Display & Accessibility
          </Text>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Theme section ─────────────────────────────────────────────── */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>
          THEME
        </Text>

        <View
          style={styles.optionList}
          accessibilityRole="radiogroup"
          accessibilityLabel="Theme selector"
        >
          {THEME_OPTIONS.map((opt) => (
            <ThemeOptionRow
              key={opt.id}
              option={opt}
              selected={theme === opt.id}
              minTouchTarget={minTouchTarget}
              onSelect={setTheme}
            />
          ))}
        </View>

        {/* DeafBlind callout */}
        {isHighContrast && (
          <View
            style={[
              styles.hcBanner,
              { backgroundColor: '#1A1A00', borderColor: '#FFFF00' },
            ]}
            accessible
            accessibilityRole="text"
            accessibilityLabel="High-Contrast mode is active. Touch targets are 56 points minimum."
          >
            <Text style={styles.hcBannerIcon}>⚡</Text>
            <Text style={[styles.hcBannerText, { color: '#FFFF00' }]}>
              High-Contrast active — touch targets ≥ 56 pt. Optimised for Braille displays.
            </Text>
          </View>
        )}

        {/* ── Sound section ────────────────────────────────────────────── */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted, marginTop: 28 }]}>
          SOUND
        </Text>
        <View
          style={[styles.soundRow, { backgroundColor: colors.surface, borderColor: colors.border }]}
          accessible
          accessibilityRole="none"
        >
          <View style={styles.soundRowLeft}>
            <Feather
              name="volume-2"
              size={isHighContrast ? 20 : 16}
              color={ringtoneSoundEnabled ? colors.primary : colors.textMuted}
            />
            <View style={styles.soundRowText}>
              <Text style={[styles.soundLabel, { color: colors.text, fontSize: isHighContrast ? 16 : 14 }]}>
                Ringtone Sound
              </Text>
              <Text style={[styles.soundDesc, { color: colors.textMuted, fontSize: isHighContrast ? 13 : 11 }]}>
                Play audio during incoming and outgoing calls.
              </Text>
            </View>
          </View>
          <Switch
            value={ringtoneSoundEnabled}
            onValueChange={handleRingtoneToggle}
            trackColor={{ false: colors.border, true: colors.primary + '88' }}
            thumbColor={ringtoneSoundEnabled ? colors.primary : colors.textMuted}
            accessibilityLabel="Ringtone Sound toggle"
            accessibilityRole="switch"
          />
        </View>

        {/* ── Accessibility section ──────────────────────────────────────── */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted, marginTop: 28 }]}>
          ACCESSIBILITY
        </Text>

        <A11yInfoCard
          icon="volume-2"
          title="VoiceOver & TalkBack"
          body="All interactive controls have accessibilityLabel and accessibilityHint props. Screen readers will announce button names and actions."
        />
        <A11yInfoCard
          icon="target"
          title="Touch Target Sizes"
          body={`Primary buttons and tab icons meet the ${minTouchTarget} pt minimum. DeafBlind mode enlarges all targets to 56 pt.`}
        />
        <A11yInfoCard
          icon="type"
          title="Live Captions"
          body="Real-time captions appear over the call screen and can be toggled with the CC button. A native dev build enables full LiveKit transcription."
        />
        <A11yInfoCard
          icon="edit-3"
          title="Shared Notepad"
          body="Participants can type key details (phone numbers, names, dosages) during a call. Designed for users who cannot speak or hear."
        />

        {/* ── Developer section ─────────────────────────────────────────── */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted, marginTop: 28 }]}>
          DEVELOPER
        </Text>

        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            router.push('/call-diagnostics');
          }}
          style={({ pressed }) => [
            styles.navRow,
            {
              backgroundColor: colors.surface,
              borderColor:     colors.border,
              opacity:         pressed ? 0.80 : 1,
              minHeight:       minTouchTarget,
            },
          ]}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Call Diagnostics"
          accessibilityHint="View diagnostic logs and session checkpoints for call debugging"
          testID="call-diagnostics-nav"
        >
          <Feather
            name="activity"
            size={isHighContrast ? 20 : 17}
            color={colors.primary}
          />
          <View style={styles.navRowText}>
            <Text style={[styles.navLabel, { color: colors.text, fontSize: isHighContrast ? 16 : 14 }]}>
              Call Diagnostics
            </Text>
            <Text style={[styles.navDesc, { color: colors.textMuted, fontSize: isHighContrast ? 13 : 11 }]}>
              View session checkpoints and diagnostic logs.
            </Text>
          </View>
          <Feather
            name="chevron-right"
            size={isHighContrast ? 20 : 16}
            color={colors.textMuted}
          />
        </Pressable>

        {/* Version tag */}
        <Text style={[styles.versionNote, { color: colors.textMuted }]}>
          TangIKO · Phase 5 · Accessibility Baseline
        </Text>
      </ScrollView>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1 },

  header: {
    flexDirection:     'row',
    alignItems:        'center',
    gap:               10,
    paddingHorizontal: 20,
    paddingBottom:     16,
    borderBottomWidth: 1,
  },
  headerTitle: { fontWeight: '700' },

  content: { paddingHorizontal: 16, paddingTop: 20 },

  sectionLabel: {
    fontSize:      11,
    fontWeight:    '700',
    letterSpacing: 1.2,
    marginBottom:  10,
    marginLeft:    4,
  },

  optionList: { gap: 8, marginBottom: 8 },

  optionRow: {
    flexDirection:     'row',
    alignItems:        'center',
    gap:               14,
    borderRadius:      14,
    borderWidth:       1.5,
    paddingHorizontal: 14,
    paddingVertical:   12,
  },
  optionRowDeafblind: {
    borderWidth: 2,
    paddingVertical: 14,
  },

  swatch: {
    borderRadius: 10,
    borderWidth:  1,
    alignItems:   'center',
    justifyContent: 'center',
    flexShrink:   0,
    overflow:     'hidden',
  },
  swatchText:      { fontSize: 13, fontWeight: '800' },
  swatchBadge: {
    position:          'absolute',
    bottom:            2,
    left:              2,
    right:             2,
    backgroundColor:   'rgba(0,0,0,0.55)',
    borderRadius:      4,
    alignItems:        'center',
  },
  swatchBadgeText: { color: '#FFFFFF', fontSize: 7, fontWeight: '700' },

  optionText:     { flex: 1 },
  optionLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 3 },
  optionLabel:    { fontWeight: '700' },
  optionDesc:     { lineHeight: 18 },

  radioOuter:  { borderWidth: 2, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  radioInner:  {},

  hcBanner: {
    flexDirection:     'row',
    alignItems:        'center',
    gap:               10,
    borderRadius:      12,
    borderWidth:       2,
    padding:           14,
    marginTop:         8,
  },
  hcBannerIcon: { fontSize: 20 },
  hcBannerText: { flex: 1, fontSize: 13, fontWeight: '600', lineHeight: 20 },

  infoCard: {
    flexDirection:     'row',
    alignItems:        'flex-start',
    gap:               12,
    borderRadius:      12,
    borderWidth:       1,
    padding:           14,
    marginBottom:      8,
  },
  infoCardText:  { flex: 1 },
  infoCardTitle: { fontWeight: '700', marginBottom: 3 },
  infoCardBody:  { lineHeight: 18 },

  // Sound section
  soundRow: {
    flexDirection:     'row',
    alignItems:        'center',
    justifyContent:    'space-between',
    borderRadius:      14,
    borderWidth:       1.5,
    paddingHorizontal: 14,
    paddingVertical:   14,
    marginBottom:      8,
  },
  soundRowLeft:  { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  soundRowText:  { flex: 1, gap: 2 },
  soundLabel:    { fontWeight: '700' },
  soundDesc:     { lineHeight: 16 },

  versionNote: {
    textAlign:  'center',
    fontSize:   11,
    marginTop:  24,
    marginBottom: 8,
  },

  navRow: {
    flexDirection:     'row',
    alignItems:        'center',
    gap:               12,
    borderRadius:      14,
    borderWidth:       1.5,
    paddingHorizontal: 14,
    paddingVertical:   12,
    marginBottom:      8,
  },
  navRowText: { flex: 1 },
  navLabel:   { fontWeight: '700' },
  navDesc:    { lineHeight: 16, marginTop: 2 },
});
