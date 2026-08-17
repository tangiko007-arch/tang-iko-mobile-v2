/**
 * my-bookings.tsx
 *
 * Shows the authenticated user's interpreter bookings separated into
 * Upcoming and Past sections.  Data comes from the real PostgreSQL backend.
 *
 * FIX-018 — Part 21-25.
 */

import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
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
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { getMyBookings, type MyBooking } from '@/services/bookingApi';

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

// ─── Date/time formatting ─────────────────────────────────────────────────────

function formatDate(dateStr: string): string {
  // YYYY-MM-DD → human date
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-NG', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(t: string): string {
  const [hStr, mStr] = t.split(':');
  const h = parseInt(hStr, 10);
  const m = mStr ?? '00';
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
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

// ─── Booking card ─────────────────────────────────────────────────────────────

const AVATAR_COLORS = [
  { bg: '#DBEAFE', fg: '#1E40AF' },
  { bg: '#D1FAE5', fg: '#065F46' },
  { bg: '#FEF3C7', fg: '#92400E' },
  { bg: '#FCE7F3', fg: '#9D174D' },
  { bg: '#EDE9FE', fg: '#5B21B6' },
];

interface BookingCardProps {
  booking: MyBooking;
  index: number;
  colors: any;
}

function BookingCard({ booking, index, colors }: BookingCardProps) {
  const palette = AVATAR_COLORS[index % AVATAR_COLORS.length];
  const initials = getInitials(booking.interpreter.name);
  const sm = statusMeta(booking.status);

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
        <DetailRow icon="clock"
          label={`${formatTime(booking.startTime)} · ${formatDuration(booking.duration)}`}
          colors={colors}
        />
        <DetailRow icon="monitor" label={serviceLabel(booking.serviceType)} colors={colors} />
        <DetailRow icon="globe"   label={booking.preferredLanguage}         colors={colors} />
      </View>
    </View>
  );
}

function DetailRow({ icon, label, colors }: { icon: string; label: string; colors: any }) {
  return (
    <View style={styles.detailRow}>
      <Feather name={icon as any} size={13} color={colors.textMuted} style={styles.detailIcon} />
      <Text style={[styles.detailLabel, { color: colors.textMuted }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

// ─── Section header ───────────────────────────────────────────────────────────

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

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function MyBookingsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();

  const [bookings, setBookings] = useState<MyBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const upcoming = bookings.filter((b) => b.isUpcoming);
  const past     = bookings.filter((b) => !b.isUpcoming);
  const topPad   = Platform.OS === 'web' ? 20 : insets.top;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[
        styles.header,
        { paddingTop: topPad + 10, backgroundColor: colors.background, borderBottomColor: colors.border },
      ]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn} hitSlop={8}>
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
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void fetchBookings(true); }} />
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
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void fetchBookings(true); }} />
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
          data={[]}                // dummy — we render sections manually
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
                  <BookingCard key={b.id} booking={b} index={i} colors={colors} />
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
                  <BookingCard key={b.id} booking={b} index={i + upcoming.length} colors={colors} />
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
  root:   { flex: 1 },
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

  emptySectionText: {
    fontSize: 13,
    textAlign: 'center',
    paddingHorizontal: 24,
    paddingBottom: 8,
  },

  // Card
  card: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar:     { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 15, fontWeight: '700' },
  nameBlock:  { flex: 1 },
  interpName: { fontSize: 14, fontWeight: '700' },
  interpRole: { fontSize: 11, marginTop: 1 },
  statusBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  statusText:  { fontSize: 11, fontWeight: '700' },

  // Details
  detailsGrid: { gap: 6 },
  detailRow:   { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailIcon:  { width: 16 },
  detailLabel: { fontSize: 12, flex: 1 },

  // Empty state
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyBody:  { fontSize: 13, textAlign: 'center', lineHeight: 18 },

  // Error state
  errorText:     { fontSize: 14, textAlign: 'center' },
  retryBtn:      { borderRadius: 10, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 8, marginTop: 4 },
  retryBtnText:  { fontSize: 14, fontWeight: '600' },
});
