/**
 * book-interpreter.tsx
 *
 * Full-featured interpreter booking screen for Tang Ikô.
 * Allows users to select service type, language, purpose, date, time,
 * duration, add notes, search for available interpreters, and confirm a booking.
 */

import React, { useState, useCallback } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import {
  getAvailableInterpreters,
  createBooking,
  type Interpreter,
  type BookingResult,
} from '@/services/bookingApi';

// ─── Constants ────────────────────────────────────────────────────────────────

const SERVICE_TYPES = [
  { id: 'vrs',     label: 'VRS',      full: 'Video Relay Service' },
  { id: 'vri',     label: 'VRI',      full: 'Video Remote Interpreting' },
  { id: 'onsite',  label: 'On-site',  full: 'In-Person Interpreter' },
  { id: 'phone',   label: 'Phone',    full: 'Phone Interpreting' },
];

const LANGUAGES = [
  'Nigerian Sign Language',
  'American Sign Language',
  'Ibibio Language',
  'Eket Language',
  'Annang Language',
  'Oron Language',
  'Igbo Language',
  'Hausa Language',
  'Yoruba Language',
];

const PURPOSES = [
  { id: 'medical',      label: 'Medical / Healthcare',    icon: '🏥' },
  { id: 'legal',        label: 'Legal / Court',           icon: '⚖️' },
  { id: 'educational',  label: 'Educational / Academic',  icon: '📚' },
  { id: 'personal',     label: 'Personal / Social',       icon: '👥' },
  { id: 'business',     label: 'Business / Professional', icon: '💼' },
];

const DURATIONS = [30, 45, 60, 90, 120];

function formatDurationLabel(mins: number) {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

/** Next 14 days starting from tomorrow */
function buildDateOptions(): Date[] {
  const dates: Date[] = [];
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  for (let i = 1; i <= 14; i++) {
    const d = new Date(base);
    d.setDate(d.getDate() + i);
    dates.push(d);
  }
  return dates;
}

const DATE_OPTIONS = buildDateOptions();

function formatDateLabel(d: Date): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  const day = d.toLocaleDateString('en-NG', { weekday: 'short', month: 'short', day: 'numeric' });
  if (diff === 1) return `Tomorrow · ${day}`;
  return day;
}

function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Time slots from 07:00 to 19:00 in 30-min increments */
function buildTimeSlots(): string[] {
  const slots: string[] = [];
  for (let h = 7; h <= 19; h++) {
    for (const m of [0, 30]) {
      if (h === 19 && m === 30) break;
      slots.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
    }
  }
  return slots;
}

const TIME_SLOTS = buildTimeSlots();

function formatTimeLabel(t: string): string {
  const [hStr, mStr] = t.split(':');
  const h = parseInt(hStr, 10);
  const m = mStr;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${m} ${ampm}`;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function SectionLabel({ label, colors }: { label: string; colors: any }) {
  return (
    <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>{label.toUpperCase()}</Text>
  );
}

interface PickerModalProps {
  visible: boolean;
  title: string;
  options: { id: string; label: string }[];
  selected: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  colors: any;
}

function PickerModal({ visible, title, options, selected, onSelect, onClose, colors }: PickerModalProps) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.modalOverlay} onPress={onClose}>
        <View style={[styles.modalSheet, { backgroundColor: colors.surface }]}>
          <View style={[styles.modalHandle, { backgroundColor: colors.border }]} />
          <Text style={[styles.modalTitle, { color: colors.text }]}>{title}</Text>
          <FlatList
            data={options}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => { onSelect(item.id); onClose(); }}
                style={({ pressed }) => [
                  styles.modalOption,
                  {
                    backgroundColor: item.id === selected
                      ? colors.primary + '15'
                      : pressed ? colors.muted : 'transparent',
                    borderColor: item.id === selected ? colors.primary + '40' : 'transparent',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.modalOptionText,
                    { color: item.id === selected ? colors.primary : colors.text, fontWeight: item.id === selected ? '700' : '500' },
                  ]}
                >
                  {item.label}
                </Text>
                {item.id === selected && (
                  <Feather name="check" size={16} color={colors.primary} />
                )}
              </Pressable>
            )}
            style={{ maxHeight: 320 }}
          />
        </View>
      </Pressable>
    </Modal>
  );
}

// Avatar colour palette — cycles by interpreter index
const AVATAR_COLORS = [
  { bg: '#FEF3C7', fg: '#D97706' },
  { bg: '#DBEAFE', fg: '#2563EB' },
  { bg: '#FCE7F3', fg: '#DB2777' },
  { bg: '#D1FAE5', fg: '#059669' },
  { bg: '#EDE9FE', fg: '#7C3AED' },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

interface InterpreterCardProps {
  interpreter: Interpreter;
  index: number;
  onBook: (id: string, mode: 'audio' | 'video') => void;
  booking: boolean;
  colors: any;
}

function InterpreterCard({ interpreter, index, onBook, booking, colors }: InterpreterCardProps) {
  const palette = AVATAR_COLORS[index % AVATAR_COLORS.length];
  const initials = getInitials(interpreter.name);

  return (
    <View style={[styles.interpCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {/* Top row: avatar + name block + rating */}
      <View style={styles.interpTopRow}>
        {/* Avatar */}
        <View style={[styles.interpAvatar, { backgroundColor: palette.bg }]}>
          <Text style={[styles.interpAvatarText, { color: palette.fg }]}>{initials}</Text>
        </View>

        {/* Name + badge */}
        <View style={styles.interpNameBlock}>
          <Text style={[styles.interpName, { color: colors.text }]} numberOfLines={1}>
            {interpreter.name}
          </Text>
          <Text style={[styles.interpBadge, { color: colors.textMuted }]}>Interpreter</Text>
        </View>

        {/* Rating pill */}
        <View style={styles.ratingPill}>
          <Text style={styles.ratingStar}>★</Text>
          <Text style={styles.ratingValue}>{interpreter.rating.toFixed(1)}</Text>
        </View>
      </View>

      {/* Availability */}
      <View style={styles.availRow}>
        <View style={styles.availDot} />
        <Text style={styles.availText}>Available</Text>
      </View>

      {/* Bio */}
      {!!interpreter.bio && (
        <Text style={[styles.interpBio, { color: colors.textMuted }]} numberOfLines={2}>
          {interpreter.bio}
        </Text>
      )}

      {/* Action buttons */}
      <View style={styles.interpActions}>
        <Pressable
          onPress={() => onBook(interpreter.id, 'audio')}
          disabled={booking}
          style={({ pressed }) => [
            styles.audioBtn,
            { opacity: pressed ? 0.8 : 1 },
          ]}
        >
          {booking ? (
            <ActivityIndicator size="small" color="#059669" />
          ) : (
            <>
              <Feather name="phone" size={14} color="#059669" />
              <Text style={styles.audioBtnText}>Audio</Text>
            </>
          )}
        </Pressable>

        <Pressable
          onPress={() => onBook(interpreter.id, 'video')}
          disabled={booking}
          style={({ pressed }) => [
            styles.videoBtn,
            { opacity: pressed ? 0.8 : 1 },
          ]}
        >
          {booking ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Feather name="video" size={14} color="#FFFFFF" />
              <Text style={styles.videoBtnText}>Video</Text>
            </>
          )}
        </Pressable>

        <Pressable
          onPress={() => onBook(interpreter.id, 'video')}
          disabled={booking}
          style={({ pressed }) => [
            styles.iconBtn,
            { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Feather name="activity" size={16} color={colors.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

// ─── Confirmation overlay ─────────────────────────────────────────────────────

function ConfirmationOverlay({
  result,
  onDone,
  colors,
}: {
  result: BookingResult;
  onDone: () => void;
  colors: any;
}) {
  const [h, m] = result.startTime.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  const timeStr = `${h12}:${String(m).padStart(2, '0')} ${ampm}`;

  const [dy, mo, da] = result.bookingDate.split('-').map(Number);
  const dateObj = new Date(dy, mo - 1, da);
  const dateStr = dateObj.toLocaleDateString('en-NG', { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <View style={[styles.confirmOverlay, { backgroundColor: colors.background }]}>
      <View style={[styles.confirmIconWrap, { backgroundColor: '#008A44' + '18' }]}>
        <Feather name="check-circle" size={52} color="#008A44" />
      </View>
      <Text style={[styles.confirmTitle, { color: colors.text }]}>Booking Confirmed!</Text>
      <Text style={[styles.confirmSubtitle, { color: colors.textMuted }]}>
        Your session has been scheduled
      </Text>

      <View style={[styles.confirmCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <ConfirmRow icon="user" label="Interpreter" value={result.interpreterName} colors={colors} />
        <ConfirmRow icon="calendar" label="Date" value={dateStr} colors={colors} />
        <ConfirmRow icon="clock" label="Time" value={`${timeStr} · ${formatDurationLabel(result.duration)}`} colors={colors} />
        <ConfirmRow icon="video" label="Service" value={SERVICE_TYPES.find((s) => s.id === result.serviceType)?.full ?? result.serviceType} colors={colors} />
        <ConfirmRow icon="globe" label="Language" value={result.preferredLanguage} colors={colors} last />
      </View>

      <Text style={[styles.confirmNote, { color: colors.textMuted }]}>
        You'll receive a reminder 30 minutes before your session.
      </Text>

      <Pressable
        onPress={onDone}
        style={({ pressed }) => [
          styles.confirmDoneBtn,
          { backgroundColor: '#008A44', opacity: pressed ? 0.87 : 1 },
        ]}
      >
        <Text style={styles.confirmDoneText}>Back to Home</Text>
      </Pressable>
    </View>
  );
}

function ConfirmRow({
  icon,
  label,
  value,
  colors,
  last,
}: {
  icon: any;
  label: string;
  value: string;
  colors: any;
  last?: boolean;
}) {
  return (
    <View
      style={[
        styles.confirmRow,
        !last && { borderBottomWidth: 1, borderBottomColor: colors.border },
      ]}
    >
      <View style={[styles.confirmRowIcon, { backgroundColor: colors.background }]}>
        <Feather name={icon} size={14} color={colors.textMuted} />
      </View>
      <View style={styles.confirmRowContent}>
        <Text style={[styles.confirmRowLabel, { color: colors.textMuted }]}>{label}</Text>
        <Text style={[styles.confirmRowValue, { color: colors.text }]}>{value}</Text>
      </View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function BookInterpreterScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();

  // Form state
  const [serviceType, setServiceType] = useState('vrs');
  const [language, setLanguage] = useState(LANGUAGES[0]);
  const [purpose, setPurpose] = useState('medical');
  const [bookingDate, setBookingDate] = useState(DATE_OPTIONS[0]);
  const [startTime, setStartTime] = useState('10:00');
  const [duration, setDuration] = useState(60);
  const [description, setDescription] = useState('');
  const [specialRequests, setSpecialRequests] = useState('');

  // Picker visibility
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [showPurposePicker, setShowPurposePicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);

  // Results state
  const [interpreters, setInterpreters] = useState<Interpreter[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [bookingId, setBookingId] = useState<string | null>(null); // which interpreter is being booked
  const [confirmation, setConfirmation] = useState<BookingResult | null>(null);

  const handleSearch = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSearching(true);
    setHasSearched(false);
    setInterpreters([]);
    try {
      const results = await getAvailableInterpreters(
        toISODate(bookingDate),
        startTime,
        duration
      );
      setInterpreters(results);
      setHasSearched(true);
    } catch {
      Alert.alert('Error', 'Could not fetch interpreters. Please try again.');
    } finally {
      setSearching(false);
    }
  }, [bookingDate, startTime, duration]);

  const handleBook = useCallback(
    async (interpreterId: string, _mode: 'audio' | 'video' = 'video') => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      const token = session?.accessToken;
      if (!token) {
        Alert.alert('Not signed in', 'Please sign in to book a session.');
        return;
      }
      setBookingId(interpreterId);
      try {
        const result = await createBooking(
          {
            interpreterId,
            serviceType,
            preferredLanguage: language,
            purpose,
            bookingDate: toISODate(bookingDate),
            startTime,
            duration,
            description: description.trim() || undefined,
            specialRequests: specialRequests.trim() || undefined,
          },
          token
        );
        setConfirmation(result);
      } catch (err: any) {
        Alert.alert('Booking failed', err?.message ?? 'Please try again.');
      } finally {
        setBookingId(null);
      }
    },
    [session, serviceType, language, purpose, bookingDate, startTime, duration, description, specialRequests]
  );

  if (confirmation) {
    return (
      <ConfirmationOverlay
        result={confirmation}
        onDone={() => router.replace('/(tabs)')}
        colors={colors}
      />
    );
  }

  const topPad = Platform.OS === 'web' ? 20 : insets.top;
  const selectedPurpose = PURPOSES.find((p) => p.id === purpose);

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 10, backgroundColor: colors.background, borderBottomColor: colors.border }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn} hitSlop={8}>
          <Feather name="arrow-left" size={22} color={colors.text} />
        </Pressable>
        <View style={styles.headerTitleWrap}>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Book an Interpreter</Text>
          <Text style={[styles.headerSubtitle, { color: colors.textMuted }]}>Schedule a session</Text>
        </View>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 32 : 100) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* ── Service Type ── */}
        <SectionLabel label="Service Type" colors={colors} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>
          {SERVICE_TYPES.map((s) => {
            const active = serviceType === s.id;
            return (
              <Pressable
                key={s.id}
                onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setServiceType(s.id); }}
                style={[
                  styles.pill,
                  {
                    backgroundColor: active ? '#3B82F6' : colors.surface,
                    borderColor: active ? '#3B82F6' : colors.border,
                  },
                ]}
              >
                <Text style={[styles.pillText, { color: active ? '#FFFFFF' : colors.text }]}>
                  {s.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Text style={[styles.pillHint, { color: colors.textMuted }]}>
          {SERVICE_TYPES.find((s) => s.id === serviceType)?.full}
        </Text>

        {/* ── Preferred Language ── */}
        <SectionLabel label="Preferred Language" colors={colors} />
        <Pressable
          onPress={() => setShowLangPicker(true)}
          style={[styles.selector, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <Feather name="globe" size={16} color={colors.textMuted} />
          <Text style={[styles.selectorText, { color: colors.text }]} numberOfLines={1}>{language}</Text>
          <Feather name="chevron-down" size={16} color={colors.textMuted} />
        </Pressable>

        {/* ── Purpose ── */}
        <SectionLabel label="Purpose" colors={colors} />
        <Pressable
          onPress={() => setShowPurposePicker(true)}
          style={[styles.selector, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <Text style={styles.selectorEmoji}>{selectedPurpose?.icon}</Text>
          <Text style={[styles.selectorText, { color: colors.text }]}>{selectedPurpose?.label}</Text>
          <Feather name="chevron-down" size={16} color={colors.textMuted} />
        </Pressable>

        {/* ── Date & Time ── */}
        <SectionLabel label="Date & Time" colors={colors} />
        <View style={styles.dateTimeRow}>
          <Pressable
            onPress={() => setShowDatePicker(true)}
            style={[styles.selectorHalf, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <Feather name="calendar" size={15} color={colors.textMuted} />
            <Text style={[styles.selectorHalfText, { color: colors.text }]} numberOfLines={1}>
              {bookingDate.toLocaleDateString('en-NG', { weekday: 'short', month: 'short', day: 'numeric' })}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setShowTimePicker(true)}
            style={[styles.selectorHalf, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <Feather name="clock" size={15} color={colors.textMuted} />
            <Text style={[styles.selectorHalfText, { color: colors.text }]}>
              {formatTimeLabel(startTime)}
            </Text>
          </Pressable>
        </View>

        {/* ── Duration ── */}
        <SectionLabel label="Duration" colors={colors} />
        <View style={styles.pillRow}>
          {DURATIONS.map((d) => {
            const active = duration === d;
            return (
              <Pressable
                key={d}
                onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setDuration(d); }}
                style={[
                  styles.pill,
                  {
                    backgroundColor: active ? '#3B82F6' : colors.surface,
                    borderColor: active ? '#3B82F6' : colors.border,
                  },
                ]}
              >
                <Text style={[styles.pillText, { color: active ? '#FFFFFF' : colors.text }]}>
                  {formatDurationLabel(d)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* ── Description ── */}
        <SectionLabel label="Description (optional)" colors={colors} />
        <TextInput
          style={[styles.textArea, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          placeholder="Brief notes on the appointment or topic…"
          placeholderTextColor={colors.textMuted}
          value={description}
          onChangeText={setDescription}
          multiline
          numberOfLines={3}
          textAlignVertical="top"
          returnKeyType="next"
        />

        {/* ── Special Requests ── */}
        <SectionLabel label="Special Requests (optional)" colors={colors} />
        <TextInput
          style={[styles.textArea, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          placeholder="Any accessibility needs, preferred dialect, etc…"
          placeholderTextColor={colors.textMuted}
          value={specialRequests}
          onChangeText={setSpecialRequests}
          multiline
          numberOfLines={2}
          textAlignVertical="top"
          returnKeyType="done"
        />

        {/* ── Search CTA ── */}
        <Pressable
          onPress={handleSearch}
          disabled={searching}
          style={({ pressed }) => [
            styles.searchBtn,
            {
              backgroundColor: searching ? '#3B82F6' + '88' : '#3B82F6',
              opacity: pressed ? 0.88 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          {searching ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Feather name="search" size={18} color="#FFFFFF" />
              <Text style={styles.searchBtnText}>Find Available Interpreters</Text>
            </>
          )}
        </Pressable>

        {/* ── Results ── */}
        {hasSearched && (
          <>
            <View style={styles.resultsHeader}>
              <Text style={[styles.resultsTitle, { color: colors.text }]}>
                {interpreters.length} Interpreter{interpreters.length !== 1 ? 's' : ''} Available
              </Text>
              <Text style={[styles.resultsSubtitle, { color: colors.textMuted }]}>
                {bookingDate.toLocaleDateString('en-NG', { weekday: 'short', month: 'short', day: 'numeric' })}
                {'  ·  '}{formatTimeLabel(startTime)}
                {'  ·  '}{formatDurationLabel(duration)}
              </Text>
            </View>

            {interpreters.length === 0 ? (
              <View style={[styles.emptyResults, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Feather name="user-x" size={32} color={colors.textMuted} />
                <Text style={[styles.emptyResultsText, { color: colors.textMuted }]}>
                  No interpreters available for this slot.{'\n'}Try a different time or date.
                </Text>
              </View>
            ) : (
              <View style={styles.interpList}>
                {interpreters.map((interp, idx) => (
                  <InterpreterCard
                    key={interp.id}
                    interpreter={interp}
                    index={idx}
                    onBook={handleBook}
                    booking={bookingId === interp.id}
                    colors={colors}
                  />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* ── Picker modals ── */}

      {/* Language picker */}
      <PickerModal
        visible={showLangPicker}
        title="Preferred Language"
        options={LANGUAGES.map((l) => ({ id: l, label: l }))}
        selected={language}
        onSelect={setLanguage}
        onClose={() => setShowLangPicker(false)}
        colors={colors}
      />

      {/* Purpose picker */}
      <PickerModal
        visible={showPurposePicker}
        title="Purpose"
        options={PURPOSES.map((p) => ({ id: p.id, label: `${p.icon}  ${p.label}` }))}
        selected={purpose}
        onSelect={setPurpose}
        onClose={() => setShowPurposePicker(false)}
        colors={colors}
      />

      {/* Date picker */}
      <PickerModal
        visible={showDatePicker}
        title="Select Date"
        options={DATE_OPTIONS.map((d) => ({ id: toISODate(d), label: formatDateLabel(d) }))}
        selected={toISODate(bookingDate)}
        onSelect={(id) => {
          const d = DATE_OPTIONS.find((o) => toISODate(o) === id);
          if (d) setBookingDate(d);
        }}
        onClose={() => setShowDatePicker(false)}
        colors={colors}
      />

      {/* Time picker */}
      <PickerModal
        visible={showTimePicker}
        title="Select Start Time"
        options={TIME_SLOTS.map((t) => ({ id: t, label: formatTimeLabel(t) }))}
        selected={startTime}
        onSelect={setStartTime}
        onClose={() => setShowTimePicker(false)}
        colors={colors}
      />
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  backBtn: { width: 36, alignItems: 'flex-start' },
  headerTitleWrap: { flex: 1, alignItems: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  headerSubtitle: { fontSize: 11, marginTop: 1 },
  scroll: { paddingHorizontal: 16, paddingTop: 20, gap: 0 },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
    marginTop: 20,
  },
  // Pills
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  pill: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  pillText: { fontSize: 13, fontWeight: '700' },
  pillHint: { fontSize: 11, marginTop: 4, marginBottom: 4 },
  // Selectors
  selector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 2,
  },
  selectorText: { flex: 1, fontSize: 14, fontWeight: '600' },
  selectorEmoji: { fontSize: 16 },
  dateTimeRow: { flexDirection: 'row', gap: 10, marginBottom: 2 },
  selectorHalf: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 13,
  },
  selectorHalfText: { flex: 1, fontSize: 13, fontWeight: '600' },
  // Text inputs
  textArea: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    minHeight: 72,
    marginBottom: 2,
  },
  // Search button
  searchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 16,
    paddingVertical: 16,
    marginTop: 28,
    marginBottom: 4,
  },
  searchBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  // Results
  resultsHeader: { marginTop: 28, marginBottom: 14 },
  resultsTitle: { fontSize: 17, fontWeight: '800' },
  resultsSubtitle: { fontSize: 12, marginTop: 2 },
  interpList: { gap: 14 },
  // Card
  interpCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 10,
  },
  interpTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  interpAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  interpAvatarText: { fontSize: 17, fontWeight: '900' },
  interpNameBlock: { flex: 1 },
  interpName: { fontSize: 15, fontWeight: '800', lineHeight: 20 },
  interpBadge: { fontSize: 12, fontWeight: '500', marginTop: 1 },
  ratingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    borderRadius: 20,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  ratingStar: { color: '#D97706', fontSize: 12 },
  ratingValue: { color: '#92400E', fontSize: 12, fontWeight: '800' },
  availRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  availDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#16A34A' },
  availText: { fontSize: 12, fontWeight: '600', color: '#16A34A' },
  interpBio: { fontSize: 12, lineHeight: 17 },
  // Action buttons
  interpActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  audioBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 9,
    backgroundColor: '#DCFCE7',
  },
  audioBtnText: { color: '#059669', fontSize: 13, fontWeight: '700' },
  videoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 9,
    backgroundColor: '#F97316',
  },
  videoBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },
  emptyResults: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 1,
    padding: 32,
    gap: 12,
    marginTop: 8,
  },
  emptyResultsText: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingBottom: 40,
    paddingTop: 12,
    maxHeight: '75%',
  },
  modalHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 16,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', marginBottom: 12, textAlign: 'center' },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 6,
  },
  modalOptionText: { fontSize: 14 },
  // Confirmation
  confirmOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 12,
  },
  confirmIconWrap: {
    width: 100,
    height: 100,
    borderRadius: 50,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  confirmTitle: { fontSize: 24, fontWeight: '900', letterSpacing: -0.5 },
  confirmSubtitle: { fontSize: 14, marginBottom: 8 },
  confirmCard: {
    width: '100%',
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  confirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  confirmRowIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  confirmRowContent: { flex: 1 },
  confirmRowLabel: { fontSize: 10, fontWeight: '600' },
  confirmRowValue: { fontSize: 13, fontWeight: '700', marginTop: 1 },
  confirmNote: { fontSize: 12, textAlign: 'center', lineHeight: 17, marginTop: 4 },
  confirmDoneBtn: {
    width: '100%',
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  confirmDoneText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
