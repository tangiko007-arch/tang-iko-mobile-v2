/**
 * my-bookings.tsx
 *
 * Shows the authenticated user's interpreter bookings separated into
 * Upcoming and Past sections.  Data comes from the real PostgreSQL backend.
 *
 * FIX-018 — Part 21-25.
 * FIX-022 — Cancel + Reschedule UX (atomic backend, advisory lock for reschedule).
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import {
  getMyBookings,
  cancelBooking,
  rescheduleBooking,
  type MyBooking,
} from '@/services/bookingApi';
import { subscribeToBookingRefresh } from '@/services/bookingRefreshBus';

// ─── Constants ────────────────────────────────────────────────────────────────

/** Statuses that allow the requester to cancel or reschedule */
const ACTIONABLE_STATUSES = ['pending', 'confirmed', 'accepted'];
const DURATIONS            = [30, 45, 60, 90, 120];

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

function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function formatDateLabel(d: Date): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  const day  = d.toLocaleDateString('en-NG', { weekday: 'short', month: 'short', day: 'numeric' });
  if (diff === 1) return `Tomorrow · ${day}`;
  return day;
}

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
  const h    = parseInt(hStr, 10);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12  = h % 12 || 12;
  return `${h12}:${mStr} ${ampm}`;
}

function formatDurationLabel(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

// ─── Status badge ─────────────────────────────────────────────────────────────

const STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  pending:   { label: 'Pending',   color: '#92400E', bg: '#FEF3C7' },
  confirmed: { label: 'Confirmed', color: '#065F46', bg: '#D1FAE5' },
  accepted:  { label: 'Confirmed', color: '#065F46', bg: '#D1FAE5' },
  cancelled: { label: 'Cancelled', color: '#991B1B', bg: '#FEE2E2' },
  rejected:  { label: 'Rejected',  color: '#991B1B', bg: '#FEE2E2' },
  completed: { label: 'Completed', color: '#1E3A5F', bg: '#DBEAFE' },
};

function statusMeta(status: string) {
  return STATUS_META[status] ?? { label: status, color: '#6B7280', bg: '#F3F4F6' };
}

// ─── Service type display ─────────────────────────────────────────────────────

const SERVICE_LABELS: Record<string, string> = {
  vrs:    'Video Relay Service',
  vri:    'Video Remote Interpreting',
  onsite: 'In-Person Interpreter',
  phone:  'Phone Interpreting',
};

function serviceLabel(id: string) {
  return SERVICE_LABELS[id] ?? id;
}

// ─── Date / time formatting ───────────────────────────────────────────────────

function formatDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-NG', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(t: string): string {
  const [hStr, mStr] = t.split(':');
  const h    = parseInt(hStr, 10);
  const m    = mStr ?? '00';
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12  = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${ampm}`;
}

function formatDuration(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// ─── Avatar palette ───────────────────────────────────────────────────────────

const AVATAR_COLORS = [
  { bg: '#DBEAFE', fg: '#1E40AF' },
  { bg: '#D1FAE5', fg: '#065F46' },
  { bg: '#FEF3C7', fg: '#92400E' },
  { bg: '#FCE7F3', fg: '#9D174D' },
  { bg: '#EDE9FE', fg: '#5B21B6' },
];

// ─── Reschedule modal ─────────────────────────────────────────────────────────

interface RescheduleModalProps {
  visible:   boolean;
  booking:   MyBooking | null;
  colors:    ReturnType<typeof useColors>;
  onClose:   () => void;
  onConfirm: (bookingId: string, date: string, startTime: string, duration: number) => Promise<void>;
}

function RescheduleModal({ visible, booking, colors, onClose, onConfirm }: RescheduleModalProps) {
  const [selDate,     setSelDate]     = useState<Date | null>(null);
  const [selTime,     setSelTime]     = useState<string>('09:00');
  const [selDuration, setSelDuration] = useState<number>(60);
  const [submitting,  setSubmitting]  = useState(false);

  // Reset selections whenever a different booking is opened
  useEffect(() => {
    if (visible && booking) {
      setSelDate(null);
      setSelTime('09:00');
      setSelDuration(booking.duration ?? 60);
      setSubmitting(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, booking?.id]);

  if (!booking) return null;

  const canSubmit = selDate !== null && !submitting;

  const handleConfirm = async () => {
    if (!selDate) return;
    setSubmitting(true);
    try {
      await onConfirm(booking.id, toISODate(selDate), selTime, selDuration);
    } catch {
      // Error already shown by the caller via Alert; just reset submitting
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <View style={[rStyles.root, { backgroundColor: colors.background }]}>
        {/* Header */}
        <View style={[rStyles.header, { borderBottomColor: colors.border }]}>
          <Pressable
            onPress={onClose}
            style={rStyles.closeBtn}
            hitSlop={8}
            accessibilityLabel="Close reschedule dialog"
            accessibilityRole="button"
          >
            <Feather name="x" size={22} color={colors.text} />
          </Pressable>
          <Text style={[rStyles.title, { color: colors.text }]}>Reschedule Booking</Text>
          <View style={{ width: 36 }} />
        </View>

        <ScrollView
          contentContainerStyle={{ paddingBottom: 48 }}
          showsVerticalScrollIndicator={false}
        >
          {/* Current schedule */}
          <View style={[rStyles.currentCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[rStyles.currentLabel, { color: colors.textMuted }]}>CURRENT SCHEDULE</Text>
            <Text style={[rStyles.currentValue, { color: colors.text }]}>
              {formatDate(booking.bookingDate)} · {formatTime(booking.startTime)} · {formatDuration(booking.duration)}
            </Text>
            <Text style={[rStyles.currentSub, { color: colors.textMuted }]}>
              with {booking.interpreter.name}
            </Text>
          </View>

          {/* Date picker */}
          <Text style={[rStyles.sectionLabel, { color: colors.textMuted }]}>NEW DATE</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingBottom: 4 }}
            style={{ marginBottom: 4 }}
          >
            {DATE_OPTIONS.map((d) => {
              const iso = toISODate(d);
              const sel = selDate ? toISODate(selDate) === iso : false;
              return (
                <Pressable
                  key={iso}
                  onPress={() => setSelDate(d)}
                  accessibilityRole="button"
                  accessibilityLabel={formatDateLabel(d)}
                  accessibilityState={{ selected: sel }}
                  style={[
                    rStyles.pill,
                    sel
                      ? { backgroundColor: colors.primary, borderColor: colors.primary }
                      : { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <Text style={[rStyles.pillText, { color: sel ? '#FFFFFF' : colors.text }]}>
                    {formatDateLabel(d)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Time picker */}
          <Text style={[rStyles.sectionLabel, { color: colors.textMuted }]}>NEW START TIME</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingBottom: 4 }}
            style={{ marginBottom: 4 }}
          >
            {TIME_SLOTS.map((t) => {
              const sel = t === selTime;
              return (
                <Pressable
                  key={t}
                  onPress={() => setSelTime(t)}
                  accessibilityRole="button"
                  accessibilityLabel={formatTimeLabel(t)}
                  accessibilityState={{ selected: sel }}
                  style={[
                    rStyles.pill,
                    sel
                      ? { backgroundColor: colors.primary, borderColor: colors.primary }
                      : { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <Text style={[rStyles.pillText, { color: sel ? '#FFFFFF' : colors.text }]}>
                    {formatTimeLabel(t)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Duration picker */}
          <Text style={[rStyles.sectionLabel, { color: colors.textMuted }]}>DURATION</Text>
          <View style={rStyles.durationRow}>
            {DURATIONS.map((d) => {
              const sel = d === selDuration;
              return (
                <Pressable
                  key={d}
                  onPress={() => setSelDuration(d)}
                  accessibilityRole="button"
                  accessibilityLabel={formatDurationLabel(d)}
                  accessibilityState={{ selected: sel }}
                  style={[
                    rStyles.durationPill,
                    sel
                      ? { backgroundColor: colors.primary, borderColor: colors.primary }
                      : { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <Text style={[rStyles.pillText, { color: sel ? '#FFFFFF' : colors.text }]}>
                    {formatDurationLabel(d)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Re-approval notice for accepted bookings */}
          {booking.status === 'accepted' && (
            <View style={[rStyles.noticeCard, { backgroundColor: colors.accent + '12', borderColor: colors.accent + '30' }]}>
              <Feather name="info" size={14} color={colors.accent} />
              <Text style={[rStyles.noticeText, { color: colors.accent }]}>
                This booking was confirmed. Rescheduling will require the interpreter to approve the new time.
              </Text>
            </View>
          )}

          {/* Confirm button */}
          <Pressable
            onPress={() => { void handleConfirm(); }}
            disabled={!canSubmit}
            accessibilityRole="button"
            accessibilityLabel={submitting ? 'Confirming reschedule' : 'Confirm reschedule'}
            accessibilityState={{ disabled: !canSubmit }}
            style={[
              rStyles.confirmBtn,
              { backgroundColor: canSubmit ? colors.primary : colors.border },
            ]}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={rStyles.confirmBtnText}>Confirm Reschedule</Text>
            )}
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const rStyles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 56 : 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  closeBtn:    { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  title:       { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700' },
  currentCard: {
    marginHorizontal: 16,
    marginTop: 20,
    marginBottom: 8,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 4,
  },
  currentLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.6 },
  currentValue: { fontSize: 14, fontWeight: '600' },
  currentSub:   { fontSize: 12 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginLeft: 16,
    marginTop: 20,
    marginBottom: 10,
  },
  pill: {
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  durationRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    marginBottom: 4,
  },
  durationPill: {
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  pillText: { fontSize: 13, fontWeight: '600' },
  noticeCard: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
    marginHorizontal: 16,
    marginTop: 20,
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
  },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 17 },
  confirmBtn: {
    marginHorizontal: 16,
    marginTop: 28,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  confirmBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});

// ─── Detail row ───────────────────────────────────────────────────────────────

function DetailRow({ icon, label, colors }: { icon: string; label: string; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={styles.detailRow}>
      <Feather name={icon as any} size={13} color={colors.textMuted} style={styles.detailIcon} />
      <Text style={[styles.detailLabel, { color: colors.textMuted }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

// ─── Booking card ─────────────────────────────────────────────────────────────

interface BookingCardProps {
  booking:       MyBooking;
  index:         number;
  colors:        ReturnType<typeof useColors>;
  actionLoading: boolean;           // true while THIS card's cancel/reschedule is in-flight
  onCancel?:     () => void;
  onReschedule?: () => void;
}

function BookingCard({ booking, index, colors, actionLoading, onCancel, onReschedule }: BookingCardProps) {
  const palette = AVATAR_COLORS[index % AVATAR_COLORS.length];
  const initials = getInitials(booking.interpreter.name);
  const sm = statusMeta(booking.status);

  const canAct = booking.isUpcoming && ACTIONABLE_STATUSES.includes(booking.status);

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {/* Top row: avatar + interpreter name + status badge */}
      <View style={styles.cardTop}>
        <View style={[styles.avatar, { backgroundColor: palette.bg }]}>
          <Text style={[styles.avatarText, { color: palette.fg }]}>{initials}</Text>
        </View>

        <View style={styles.nameBlock}>
          <Text style={[styles.interpName, { color: colors.text }]} numberOfLines={1}>
            {booking.interpreter.name}
          </Text>
          <Text style={[styles.interpRole, { color: colors.textMuted }]}>Interpreter</Text>
        </View>

        <View style={[styles.statusBadge, { backgroundColor: sm.bg }]}>
          <Text style={[styles.statusText, { color: sm.color }]}>{sm.label}</Text>
        </View>
      </View>

      {/* Details */}
      <View style={styles.detailsGrid}>
        <DetailRow icon="calendar" label={formatDate(booking.bookingDate)} colors={colors} />
        <DetailRow
          icon="clock"
          label={`${formatTime(booking.startTime)} · ${formatDuration(booking.duration)}`}
          colors={colors}
        />
        <DetailRow icon="monitor" label={serviceLabel(booking.serviceType)} colors={colors} />
        <DetailRow icon="globe"   label={booking.preferredLanguage}         colors={colors} />
      </View>

      {/* Action buttons — only for eligible upcoming bookings */}
      {canAct && (
        <View style={styles.actionRow}>
          <Pressable
            onPress={onReschedule}
            disabled={actionLoading}
            accessibilityRole="button"
            accessibilityLabel="Reschedule booking"
            accessibilityState={{ disabled: !!actionLoading }}
            style={({ pressed }) => [
              styles.rescheduleBtn,
              { borderColor: colors.primary, opacity: pressed || actionLoading ? 0.6 : 1 },
            ]}
          >
            {actionLoading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <>
                <Feather name="calendar" size={13} color={colors.primary} />
                <Text style={[styles.rescheduleBtnText, { color: colors.primary }]}>Reschedule</Text>
              </>
            )}
          </Pressable>

          <Pressable
            onPress={onCancel}
            disabled={actionLoading}
            accessibilityRole="button"
            accessibilityLabel="Cancel booking"
            accessibilityState={{ disabled: !!actionLoading }}
            style={({ pressed }) => [
              styles.cancelBtn,
              { borderColor: colors.destructive, opacity: pressed || actionLoading ? 0.6 : 1 },
            ]}
          >
            {actionLoading ? (
              <ActivityIndicator size="small" color={colors.destructive} />
            ) : (
              <>
                <Feather name="x-circle" size={13} color={colors.destructive} />
                <Text style={[styles.cancelBtnText, { color: colors.destructive }]}>Cancel Booking</Text>
              </>
            )}
          </Pressable>
        </View>
      )}
    </View>
  );
}

// ─── Section header ───────────────────────────────────────────────────────────

function SectionHeader({ title, count, colors }: { title: string; count: number; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.sectionTitle, { color: colors.text }]}>{title}</Text>
      {count > 0 && (
        <View style={[styles.countBadge, { backgroundColor: colors.accent + '22' }]}>
          <Text style={[styles.countText, { color: colors.accent }]}>{count}</Text>
        </View>
      )}
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function MyBookingsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();

  const [bookings,         setBookings]         = useState<MyBooking[]>([]);
  const [loading,          setLoading]          = useState(true);
  const [refreshing,       setRefreshing]       = useState(false);
  const [error,            setError]            = useState<string | null>(null);
  /** bookingId being actioned; null when idle */
  const [actionLoading,    setActionLoading]    = useState<string | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<MyBooking | null>(null);

  // ── Data fetch ───────────────────────────────────────────────────────────────
  const fetchBookings = useCallback(async (isRefresh = false) => {
    if (!session?.accessToken) return;
    if (!isRefresh) setLoading(true);
    setError(null);
    try {
      const data = await getMyBookings(session.accessToken);
      setBookings(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load bookings');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [session?.accessToken]);

  useFocusEffect(useCallback(() => {
    void fetchBookings(false);
  }, [fetchBookings]));

  // Re-fetch when FCM booking_cancelled / booking_rescheduled arrives
  useEffect(
    () => subscribeToBookingRefresh(() => { void fetchBookings(true); }),
    [fetchBookings],
  );

  // ── Cancel handler ───────────────────────────────────────────────────────────
  const handleCancel = useCallback((booking: MyBooking) => {
    Alert.alert(
      'Cancel this booking?',
      `${formatDate(booking.bookingDate)} at ${formatTime(booking.startTime)}\nwith ${booking.interpreter.name}`,
      [
        { text: 'Keep Booking', style: 'cancel' },
        {
          text:  'Confirm Cancellation',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(booking.id);
            try {
              await cancelBooking(booking.id);
              void fetchBookings(true);
            } catch (err: unknown) {
              Alert.alert(
                'Cancellation failed',
                err instanceof Error ? err.message : 'Please try again.',
              );
            } finally {
              setActionLoading(null);
            }
          },
        },
      ],
    );
  }, [fetchBookings]);

  // ── Reschedule confirmation (called from RescheduleModal) ───────────────────
  const handleRescheduleConfirm = useCallback(
    async (bookingId: string, date: string, startTime: string, duration: number) => {
      try {
        await rescheduleBooking(bookingId, { date, startTime, duration });
        setRescheduleTarget(null);
        void fetchBookings(true);
      } catch (err: unknown) {
        Alert.alert(
          'Reschedule failed',
          err instanceof Error ? err.message : 'Please try again.',
        );
        // Re-throw so RescheduleModal clears its submitting state
        throw err;
      }
    },
    [fetchBookings],
  );

  const upcoming = bookings.filter((b) => b.isUpcoming);
  const past     = bookings.filter((b) => !b.isUpcoming);
  const topPad   = Platform.OS === 'web' ? 20 : insets.top;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {/* Reschedule modal — full-screen slide */}
      <RescheduleModal
        visible={rescheduleTarget !== null}
        booking={rescheduleTarget}
        colors={colors}
        onClose={() => setRescheduleTarget(null)}
        onConfirm={handleRescheduleConfirm}
      />

      {/* Header */}
      <View style={[
        styles.header,
        { paddingTop: topPad + 10, backgroundColor: colors.background, borderBottomColor: colors.border },
      ]}>
        <Pressable
          onPress={() => router.back()}
          style={styles.backBtn}
          hitSlop={8}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <Feather name="arrow-left" size={22} color={colors.text} />
        </Pressable>
        <View style={styles.headerTitleWrap}>
          <Text style={[styles.headerTitle, { color: colors.text }]}>My Bookings</Text>
          <Text style={[styles.headerSub, { color: colors.textMuted }]}>Your scheduled sessions</Text>
        </View>
        <View style={{ width: 36 }} />
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      ) : error ? (
        <ScrollView
          contentContainerStyle={styles.centered}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); void fetchBookings(true); }}
            />
          }
        >
          <Feather name="alert-circle" size={32} color={colors.destructive} />
          <Text style={[styles.errorText, { color: colors.destructive }]}>{error}</Text>
          <Pressable
            onPress={() => void fetchBookings(false)}
            style={[styles.retryBtn, { borderColor: colors.accent }]}
          >
            <Text style={[styles.retryBtnText, { color: colors.accent }]}>Try again</Text>
          </Pressable>
        </ScrollView>
      ) : bookings.length === 0 ? (
        <ScrollView
          contentContainerStyle={styles.centered}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); void fetchBookings(true); }}
            />
          }
        >
          <Feather name="calendar" size={40} color={colors.textMuted} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>No bookings yet</Text>
          <Text style={[styles.emptyBody, { color: colors.textMuted }]}>
            Book a session from the home screen to get started.
          </Text>
        </ScrollView>
      ) : (
        <FlatList
          data={[]}
          renderItem={() => null}
          ListHeaderComponent={() => (
            <View style={{ paddingBottom: insets.bottom + 32 }}>
              {/* ── Upcoming ── */}
              <SectionHeader title="Upcoming" count={upcoming.length} colors={colors} />
              {upcoming.length === 0 ? (
                <Text style={[styles.emptySectionText, { color: colors.textMuted }]}>
                  No upcoming bookings
                </Text>
              ) : (
                upcoming.map((b, i) => (
                  <BookingCard
                    key={b.id}
                    booking={b}
                    index={i}
                    colors={colors}
                    actionLoading={actionLoading === b.id}
                    onCancel={() => handleCancel(b)}
                    onReschedule={() => setRescheduleTarget(b)}
                  />
                ))
              )}

              {/* ── Past ── */}
              <SectionHeader title="Past" count={past.length} colors={colors} />
              {past.length === 0 ? (
                <Text style={[styles.emptySectionText, { color: colors.textMuted }]}>
                  No past bookings
                </Text>
              ) : (
                past.map((b, i) => (
                  <BookingCard
                    key={b.id}
                    booking={b}
                    index={i + upcoming.length}
                    colors={colors}
                    actionLoading={false}
                    // No action callbacks for past bookings — past guard enforced on backend too
                  />
                ))
              )}
            </View>
          )}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); void fetchBookings(true); }}
            />
          }
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root:     { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 8,
  },
  backBtn:         { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitleWrap: { flex: 1, alignItems: 'center' },
  headerTitle:     { fontSize: 17, fontWeight: '700' },
  headerSub:       { fontSize: 12, marginTop: 1 },

  // Section
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 10,
  },
  sectionTitle:     { fontSize: 15, fontWeight: '700' },
  countBadge:       { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  countText:        { fontSize: 12, fontWeight: '700' },
  emptySectionText: { fontSize: 13, textAlign: 'center', paddingHorizontal: 24, paddingBottom: 8 },

  // Card
  card: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  cardTop:     { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar:      { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  avatarText:  { fontSize: 15, fontWeight: '700' },
  nameBlock:   { flex: 1 },
  interpName:  { fontSize: 14, fontWeight: '700' },
  interpRole:  { fontSize: 11, marginTop: 1 },
  statusBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  statusText:  { fontSize: 11, fontWeight: '700' },

  // Details
  detailsGrid: { gap: 6 },
  detailRow:   { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailIcon:  { width: 16 },
  detailLabel: { fontSize: 12, flex: 1 },

  // Action buttons
  actionRow: { flexDirection: 'row', gap: 8 },
  rescheduleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 9,
  },
  rescheduleBtnText: { fontSize: 12, fontWeight: '700' },
  cancelBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 9,
  },
  cancelBtnText: { fontSize: 12, fontWeight: '700' },

  // Empty / error states
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyBody:  { fontSize: 13, textAlign: 'center', lineHeight: 18 },
  errorText:  { fontSize: 14, textAlign: 'center' },
  retryBtn:   { borderRadius: 10, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 8, marginTop: 4 },
  retryBtnText: { fontSize: 14, fontWeight: '600' },
});
