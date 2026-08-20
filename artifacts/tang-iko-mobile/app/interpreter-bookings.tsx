/**
 * interpreter-bookings.tsx  (FIX-021)
 *
 * Interpreter Schedule screen — shows the authenticated interpreter's real
 * assigned bookings, classified into three sections:
 *
 *   Booking Requests  — status = 'pending' (with Accept / Decline actions)
 *   Upcoming Schedule — accepted/confirmed + scheduled_start > now
 *   Past              — completed, rejected, cancelled, or past accepted
 *
 * Data comes exclusively from GET /api/bookings/interpreter (server-verified
 * role + approval). No mock/seed data is used.
 *
 * FCM booking events trigger a refresh via bookingRefreshBus.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import {
  getInterpreterBookings,
  acceptBooking,
  rejectBooking,
  type InterpreterBooking,
} from '@/services/bookingApi';
import { subscribeToBookingRefresh } from '@/services/bookingRefreshBus';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SERVICE_LABELS: Record<string, string> = {
  vrs:    'Video Relay Service',
  vri:    'Video Remote Interpreting',
  onsite: 'In-Person Interpreter',
  phone:  'Phone Interpreting',
};
function serviceLabel(id: string) {
  return SERVICE_LABELS[id] ?? id;
}

function formatScheduledStart(isoStr: string | null, bookingDate: string, startTime: string): string {
  if (isoStr) {
    const d = new Date(isoStr);
    return d.toLocaleString('en-NG', {
      weekday: 'short', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true,
    });
  }
  // Fallback: compose from text columns
  const [y, m, d] = bookingDate.split('-').map(Number);
  if (y && m && d) {
    const dt = new Date(y, m - 1, d);
    const dateStr = dt.toLocaleDateString('en-NG', { weekday: 'short', month: 'short', day: 'numeric' });
    const [hStr, mStr] = startTime.split(':');
    const h = parseInt(hStr, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${dateStr} · ${h12}:${mStr ?? '00'} ${ampm}`;
  }
  return `${bookingDate} ${startTime}`;
}

function formatDuration(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function displayName(b: InterpreterBooking): string {
  return b.requesterName ?? b.requesterPhone ?? 'Unknown Requester';
}

// Classification helpers — computed client-side from server data
const now = () => new Date();

function isPending(b: InterpreterBooking): boolean {
  return b.status === 'pending';
}

function isUpcoming(b: InterpreterBooking): boolean {
  if (b.status !== 'accepted' && b.status !== 'confirmed') return false;
  if (b.scheduledStart) return new Date(b.scheduledStart) > now();
  return true; // no timestamp → assume upcoming
}

function isPast(b: InterpreterBooking): boolean {
  if (b.status === 'rejected' || b.status === 'cancelled' || b.status === 'completed') return true;
  if ((b.status === 'accepted' || b.status === 'confirmed') && b.scheduledStart) {
    return new Date(b.scheduledStart) <= now();
  }
  return false;
}

// ─── Status badge ─────────────────────────────────────────────────────────────

const STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  pending:   { label: 'Pending',   color: '#92400E', bg: '#FEF3C7' },
  confirmed: { label: 'Confirmed', color: '#065F46', bg: '#D1FAE5' },
  accepted:  { label: 'Accepted',  color: '#065F46', bg: '#D1FAE5' },
  rejected:  { label: 'Rejected',  color: '#991B1B', bg: '#FEE2E2' },
  cancelled: { label: 'Cancelled', color: '#991B1B', bg: '#FEE2E2' },
  completed: { label: 'Completed', color: '#1E3A5F', bg: '#DBEAFE' },
};
function statusMeta(status: string) {
  return STATUS_META[status] ?? { label: status, color: '#6B7280', bg: '#F3F4F6' };
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function SectionHeader({ title, count, colors }: { title: string; count: number; colors: any }) {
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

function EmptySection({ text, colors }: { text: string; colors: any }) {
  return (
    <Text style={[styles.emptySection, { color: colors.textMuted }]}>{text}</Text>
  );
}

interface PendingCardProps {
  booking: InterpreterBooking;
  colors: any;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  accepting: boolean;
  declining: boolean;
}

function PendingCard({ booking, colors, onAccept, onDecline, accepting, declining }: PendingCardProps) {
  const busy = accepting || declining;
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.accent + '55' }]}>
      {/* Requester name + new badge */}
      <View style={styles.cardTop}>
        <View style={[styles.reqBadge, { backgroundColor: colors.accent + '18' }]}>
          <Feather name="user" size={14} color={colors.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.requesterName, { color: colors.text }]} numberOfLines={1}>
            {displayName(booking)}
          </Text>
          <Text style={[styles.cardSubtitle, { color: colors.textMuted }]}>Booking Request</Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: '#FEF3C7' }]}>
          <Text style={[styles.statusText, { color: '#92400E' }]}>Pending</Text>
        </View>
      </View>

      {/* Details */}
      <View style={styles.detailGrid}>
        <View style={styles.detailRow}>
          <Feather name="calendar" size={13} color={colors.textMuted} style={styles.detailIcon} />
          <Text style={[styles.detailText, { color: colors.textMuted }]}>
            {formatScheduledStart(booking.scheduledStart, booking.bookingDate, booking.startTime)}
          </Text>
        </View>
        <View style={styles.detailRow}>
          <Feather name="clock" size={13} color={colors.textMuted} style={styles.detailIcon} />
          <Text style={[styles.detailText, { color: colors.textMuted }]}>
            {formatDuration(booking.duration)}
          </Text>
        </View>
        <View style={styles.detailRow}>
          <Feather name="monitor" size={13} color={colors.textMuted} style={styles.detailIcon} />
          <Text style={[styles.detailText, { color: colors.textMuted }]}>
            {serviceLabel(booking.serviceType)}
          </Text>
        </View>
        {booking.language ? (
          <View style={styles.detailRow}>
            <Feather name="globe" size={13} color={colors.textMuted} style={styles.detailIcon} />
            <Text style={[styles.detailText, { color: colors.textMuted }]}>
              {booking.language} (requested)
            </Text>
          </View>
        ) : null}
      </View>

      {/* Action buttons */}
      <View style={styles.actionRow}>
        <Pressable
          onPress={() => onDecline(booking.id)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={declining ? 'Declining booking' : 'Decline booking request'}
          accessibilityState={{ disabled: busy }}
          style={({ pressed }) => [
            styles.declineBtn,
            { borderColor: colors.destructive, opacity: (pressed || busy) ? 0.65 : 1 },
          ]}
        >
          {declining ? (
            <ActivityIndicator size="small" color={colors.destructive} />
          ) : (
            <Text style={[styles.declineBtnText, { color: colors.destructive }]}>Decline</Text>
          )}
        </Pressable>

        <Pressable
          onPress={() => onAccept(booking.id)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={accepting ? 'Accepting booking' : 'Accept booking request'}
          accessibilityState={{ disabled: busy }}
          style={({ pressed }) => [
            styles.acceptBtn,
            { backgroundColor: colors.primary, opacity: (pressed || busy) ? 0.7 : 1 },
          ]}
        >
          {accepting ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Text style={styles.acceptBtnText}>Accept</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function ScheduleCard({ booking, colors }: { booking: InterpreterBooking; colors: any }) {
  const sm = statusMeta(booking.status);
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.cardTop}>
        <View style={[styles.reqBadge, { backgroundColor: colors.primary + '18' }]}>
          <Feather name="user" size={14} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.requesterName, { color: colors.text }]} numberOfLines={1}>
            {displayName(booking)}
          </Text>
          <Text style={[styles.cardSubtitle, { color: colors.textMuted }]}>
            {formatScheduledStart(booking.scheduledStart, booking.bookingDate, booking.startTime)}
          </Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: sm.bg }]}>
          <Text style={[styles.statusText, { color: sm.color }]}>{sm.label}</Text>
        </View>
      </View>
      <View style={styles.detailGrid}>
        <View style={styles.detailRow}>
          <Feather name="clock" size={13} color={colors.textMuted} style={styles.detailIcon} />
          <Text style={[styles.detailText, { color: colors.textMuted }]}>
            {formatDuration(booking.duration)}
          </Text>
        </View>
        <View style={styles.detailRow}>
          <Feather name="monitor" size={13} color={colors.textMuted} style={styles.detailIcon} />
          <Text style={[styles.detailText, { color: colors.textMuted }]}>
            {serviceLabel(booking.serviceType)}
          </Text>
        </View>
      </View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function InterpreterBookingsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();

  const [bookings,   setBookings]   = useState<InterpreterBooking[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  // Per-booking action loading state
  const [accepting, setAccepting] = useState<string | null>(null); // bookingId being accepted
  const [declining, setDeclining] = useState<string | null>(null); // bookingId being declined

  const fetchingRef = useRef(false);

  const topPad    = Platform.OS === 'web' ? 20 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  // ── Fetch ──────────────────────────────────────────────────────────────────

  const fetchBookings = useCallback(async (isRefresh = false) => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    if (!isRefresh) setLoading(true);
    setError(null);
    try {
      const data = await getInterpreterBookings();
      setBookings(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bookings');
    } finally {
      setLoading(false);
      setRefreshing(false);
      fetchingRef.current = false;
    }
  }, []);

  // Refresh on focus
  useFocusEffect(useCallback(() => {
    void fetchBookings(false);
  }, [fetchBookings]));

  // Subscribe to FCM booking events via the refresh bus
  useEffect(() => {
    return subscribeToBookingRefresh(() => fetchBookings(true));
  }, [fetchBookings]);

  // ── Accept handler ────────────────────────────────────────────────────────

  const handleAccept = useCallback(async (id: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setAccepting(id);
    try {
      const result = await acceptBooking(id);
      // Update local state with server-returned status (do not trust local assumption)
      setBookings((prev) =>
        prev.map((b) => (b.id === id ? { ...b, status: result.status } : b))
      );
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      if (status === 409) {
        Alert.alert(
          'Booking already handled',
          'This booking is no longer pending.',
          [{ text: 'Refresh', onPress: () => fetchBookings(true) }]
        );
        void fetchBookings(true);
      } else {
        Alert.alert('Could not accept', err instanceof Error ? err.message : 'Please try again.');
      }
    } finally {
      setAccepting(null);
    }
  }, [fetchBookings]);

  // ── Decline handler ───────────────────────────────────────────────────────

  const handleDecline = useCallback(async (id: string) => {
    const confirmed = await new Promise<boolean>((resolve) =>
      Alert.alert(
        'Decline this booking?',
        'The requester will be notified that you could not accept.',
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Decline', style: 'destructive', onPress: () => resolve(true) },
        ]
      )
    );
    if (!confirmed) return;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setDeclining(id);
    try {
      const result = await rejectBooking(id);
      setBookings((prev) =>
        prev.map((b) => (b.id === id ? { ...b, status: result.status } : b))
      );
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      if (status === 409) {
        Alert.alert(
          'Booking already handled',
          'This booking is no longer pending.',
          [{ text: 'Refresh', onPress: () => fetchBookings(true) }]
        );
        void fetchBookings(true);
      } else {
        Alert.alert('Could not decline', err instanceof Error ? err.message : 'Please try again.');
      }
    } finally {
      setDeclining(null);
    }
  }, [fetchBookings]);

  // ── Classify bookings ─────────────────────────────────────────────────────

  const pending  = bookings.filter(isPending);
  const upcoming = bookings.filter(isUpcoming);
  const past     = bookings.filter(isPast);

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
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
          <Text style={[styles.headerTitle, { color: colors.text }]}>My Schedule</Text>
          <Text style={[styles.headerSub, { color: colors.textMuted }]}>Assigned bookings</Text>
        </View>
        <Pressable
          onPress={() => { setRefreshing(true); void fetchBookings(true); }}
          style={styles.refreshBtn}
          hitSlop={8}
        >
          <Feather name="refresh-cw" size={18} color={colors.textMuted} />
        </Pressable>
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
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingBottom: bottomPad + 32 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); void fetchBookings(true); }}
            />
          }
          showsVerticalScrollIndicator={false}
        >
          {/* ── Booking Requests ── */}
          <SectionHeader title="Booking Requests" count={pending.length} colors={colors} />
          {pending.length === 0 ? (
            <EmptySection text="No pending requests" colors={colors} />
          ) : (
            pending.map((b) => (
              <PendingCard
                key={b.id}
                booking={b}
                colors={colors}
                onAccept={handleAccept}
                onDecline={handleDecline}
                accepting={accepting === b.id}
                declining={declining === b.id}
              />
            ))
          )}

          {/* ── Upcoming Schedule ── */}
          <SectionHeader title="Upcoming Schedule" count={upcoming.length} colors={colors} />
          {upcoming.length === 0 ? (
            <EmptySection text="No upcoming sessions" colors={colors} />
          ) : (
            upcoming.map((b) => (
              <ScheduleCard key={b.id} booking={b} colors={colors} />
            ))
          )}

          {/* ── Past ── */}
          <SectionHeader title="Past" count={past.length} colors={colors} />
          {past.length === 0 ? (
            <EmptySection text="No past bookings" colors={colors} />
          ) : (
            past.map((b) => (
              <ScheduleCard key={b.id} booking={b} colors={colors} />
            ))
          )}

          {bookings.length === 0 && (
            <View style={styles.emptyState}>
              <Feather name="calendar" size={40} color={colors.textMuted} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>No bookings yet</Text>
              <Text style={[styles.emptyBody, { color: colors.textMuted }]}>
                Assigned bookings will appear here once users book you.
              </Text>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root:    { flex: 1 },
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
  backBtn:        { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  refreshBtn:     { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitleWrap: { flex: 1, alignItems: 'center' },
  headerTitle:    { fontSize: 17, fontWeight: '700' },
  headerSub:      { fontSize: 12, marginTop: 1 },

  // Section
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 10,
  },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  countBadge:   { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  countText:    { fontSize: 12, fontWeight: '700' },
  emptySection: { fontSize: 13, textAlign: 'center', paddingHorizontal: 24, paddingBottom: 8 },

  // Card shared
  card: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  cardTop:      { flexDirection: 'row', alignItems: 'center', gap: 10 },
  reqBadge:     { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  requesterName: { fontSize: 14, fontWeight: '700' },
  cardSubtitle:  { fontSize: 12, marginTop: 1 },
  statusBadge:   { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  statusText:    { fontSize: 11, fontWeight: '700' },

  // Details
  detailGrid:  { gap: 6 },
  detailRow:   { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailIcon:  { width: 16 },
  detailText:  { fontSize: 12, flex: 1 },

  // Action buttons (pending card)
  actionRow:   { flexDirection: 'row', gap: 10 },
  declineBtn: {
    flex: 1, borderRadius: 10, borderWidth: 1.5,
    paddingVertical: 10, alignItems: 'center', justifyContent: 'center',
  },
  declineBtnText: { fontSize: 14, fontWeight: '700' },
  acceptBtn: {
    flex: 1, borderRadius: 10,
    paddingVertical: 10, alignItems: 'center', justifyContent: 'center',
  },
  acceptBtnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },

  // Error state
  errorText:    { fontSize: 14, textAlign: 'center' },
  retryBtn:     { borderRadius: 10, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 8, marginTop: 4 },
  retryBtnText: { fontSize: 14, fontWeight: '600' },

  // Empty state
  emptyState: { alignItems: 'center', gap: 10, paddingHorizontal: 32, paddingTop: 48 },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyBody:  { fontSize: 13, textAlign: 'center', lineHeight: 18 },
});
