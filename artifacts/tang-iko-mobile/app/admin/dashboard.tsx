/**
 * app/admin/dashboard.tsx
 *
 * Tang Ikô — Admin Operations Dashboard
 * Real PostgreSQL-backed. No mock data.
 *
 * Sections:
 *   Overview (aggregate counts)
 *   Active Calls
 *   Recent Calls
 *   Emergency Operations
 *   Bookings
 *   → Interpreter Management link
 *
 * FIX-019
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import {
  getAdminDashboard,
  getAdminCalls,
  getAdminEmergencies,
  getAdminBookings,
  type AdminDashboard,
  type AdminCall,
  type AdminEmergency,
  type AdminBooking,
} from '@/services/adminApi';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtDate(iso: string | Date | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function fmtDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}h ${rem}m`;
}

function elapsedSince(iso: string | null): string {
  if (!iso) return '—';
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

// ─── Status colours ───────────────────────────────────────────────────────────

const CALL_STATUS: Record<string, { label: string; color: string }> = {
  calling:   { label: 'Calling',   color: '#3B82F6' },
  ringing:   { label: 'Ringing',   color: '#F59E0B' },
  connected: { label: 'Connected', color: '#10B981' },
  completed: { label: 'Completed', color: '#6B7280' },
  failed:    { label: 'Failed',    color: '#EF4444' },
  cancelled: { label: 'Cancelled', color: '#9CA3AF' },
  declined:  { label: 'Declined',  color: '#9CA3AF' },
};

const ER_STATUS: Record<string, { label: string; color: string }> = {
  searching: { label: 'Searching', color: '#F59E0B' },
  accepted:  { label: 'Accepted',  color: '#3B82F6' },
  connected: { label: 'Connected', color: '#10B981' },
  completed: { label: 'Completed', color: '#6B7280' },
  cancelled: { label: 'Cancelled', color: '#9CA3AF' },
  failed:    { label: 'Failed',    color: '#EF4444' },
};

const BOOKING_STATUS: Record<string, { label: string; color: string }> = {
  pending:   { label: 'Pending',   color: '#F59E0B' },
  confirmed: { label: 'Confirmed', color: '#10B981' },
  accepted:  { label: 'Confirmed', color: '#10B981' },
  cancelled: { label: 'Cancelled', color: '#9CA3AF' },
  rejected:  { label: 'Rejected',  color: '#EF4444' },
  completed: { label: 'Completed', color: '#6B7280' },
};

function statusDot(color: string) {
  return <View style={[styles.dot, { backgroundColor: color }]} />;
}

// ─── Section header ───────────────────────────────────────────────────────────

function SectionHeader({ title, subtitle, colors }: { title: string; subtitle?: string; colors: any }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.sectionTitle, { color: colors.text }]}>{title}</Text>
      {subtitle ? <Text style={[styles.sectionSub, { color: colors.textMuted }]}>{subtitle}</Text> : null}
    </View>
  );
}

// ─── Metric card ──────────────────────────────────────────────────────────────

interface MetricCardProps {
  label: string;
  value: number;
  icon: string;
  accentColor?: string;
  colors: any;
}

function MetricCard({ label, value, icon, accentColor = '#3B82F6', colors }: MetricCardProps) {
  return (
    <View
      style={[styles.metricCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
      accessible
      accessibilityLabel={`${label}: ${value.toLocaleString()}`}
    >
      <View style={[styles.metricIcon, { backgroundColor: accentColor + '18' }]}>
        <Feather name={icon as any} size={18} color={accentColor} />
      </View>
      <Text style={[styles.metricValue, { color: colors.text }]}>{value.toLocaleString()}</Text>
      <Text style={[styles.metricLabel, { color: colors.textMuted }]}>{label}</Text>
    </View>
  );
}

// ─── Call row ─────────────────────────────────────────────────────────────────

function CallRow({ call, colors }: { call: AdminCall; colors: any }) {
  const sm = CALL_STATUS[call.status] ?? { label: call.status, color: '#6B7280' };
  return (
    <View style={[styles.row, { borderColor: colors.border }]}>
      <View style={styles.rowLeft}>
        {statusDot(sm.color)}
        <View style={styles.rowBody}>
          <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>
            {call.callType.toUpperCase()} · {sm.label}
          </Text>
          <Text style={[styles.rowSub, { color: colors.textMuted }]}>
            {call.creatorName ?? call.creatorPhone ?? 'Unknown'} · {call.participantCount} participant{call.participantCount !== 1 ? 's' : ''}
          </Text>
          <Text style={[styles.rowSub, { color: colors.textMuted }]}>
            {fmtDate(call.createdAt)}
            {call.durationSeconds != null ? ` · ${fmtDuration(call.durationSeconds)}` : ''}
            {call.hasTranscript ? ' · 📝 transcript saved' : ''}
          </Text>
        </View>
      </View>
    </View>
  );
}

// ─── Emergency row ────────────────────────────────────────────────────────────

function EmergencyRow({ er, colors }: { er: AdminEmergency; colors: any }) {
  const sm = ER_STATUS[er.status] ?? { label: er.status, color: '#6B7280' };
  const isOpen = ['searching', 'accepted', 'connected'].includes(er.status);
  return (
    <View style={[styles.row, { borderColor: colors.border }]}>
      <View style={styles.rowLeft}>
        {statusDot(sm.color)}
        <View style={styles.rowBody}>
          <View style={styles.rowTitleRow}>
            <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>
              {sm.label} · {er.priority} priority
            </Text>
            {isOpen && (
              <View style={[styles.openBadge, { backgroundColor: sm.color + '22' }]}>
                <Text style={[styles.openBadgeText, { color: sm.color }]}>OPEN</Text>
              </View>
            )}
          </View>
          <Text style={[styles.rowSub, { color: colors.textMuted }]}>
            {er.requesterName ?? er.requesterPhone ?? er.requesterId} · {er.lga ?? 'Unknown LGA'}
          </Text>
          <Text style={[styles.rowSub, { color: colors.textMuted }]}>
            {isOpen
              ? `Waiting ${elapsedSince(er.createdAt)}`
              : `Created ${fmtDate(er.createdAt)}`}
            {er.matchedInterpreterName ? ` · Interpreter: ${er.matchedInterpreterName}` : ''}
          </Text>
        </View>
      </View>
    </View>
  );
}

// ─── Booking row ──────────────────────────────────────────────────────────────

const SVC: Record<string, string> = {
  vrs: 'VRS', vri: 'VRI', onsite: 'On-site', phone: 'Phone',
};

function BookingRow({ booking, colors }: { booking: AdminBooking; colors: any }) {
  const sm = BOOKING_STATUS[booking.status] ?? { label: booking.status, color: '#6B7280' };
  const isUpcoming = booking.scheduledStart ? new Date(booking.scheduledStart) > new Date() : false;
  return (
    <View style={[styles.row, { borderColor: colors.border }]}>
      <View style={styles.rowLeft}>
        {statusDot(sm.color)}
        <View style={styles.rowBody}>
          <View style={styles.rowTitleRow}>
            <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>
              {SVC[booking.serviceType] ?? booking.serviceType} · {sm.label}
            </Text>
            {isUpcoming && (
              <View style={[styles.openBadge, { backgroundColor: '#3B82F6' + '22' }]}>
                <Text style={[styles.openBadgeText, { color: '#3B82F6' }]}>UPCOMING</Text>
              </View>
            )}
          </View>
          <Text style={[styles.rowSub, { color: colors.textMuted }]}>
            {booking.requesterName ?? booking.requesterPhone ?? '—'} → {booking.interpreterName ?? '—'}
          </Text>
          <Text style={[styles.rowSub, { color: colors.textMuted }]}>
            {booking.scheduledStart ? fmtDate(booking.scheduledStart) : `${booking.bookingDate} ${booking.startTime}`}
            {` · ${booking.duration}min`}
          </Text>
        </View>
      </View>
    </View>
  );
}

// ─── Empty state ──────────────────────────────────────────────────────────────

function Empty({ label, colors }: { label: string; colors: any }) {
  return (
    <Text style={[styles.emptyRow, { color: colors.textMuted }]}>{label}</Text>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function AdminDashboardScreen() {
  const colors   = useColors();
  const insets   = useSafeAreaInsets();
  const router   = useRouter();
  const { session } = useAuth();

  // Client-side admin guard
  useEffect(() => {
    if (session && !session.user?.isAdmin) {
      Alert.alert('Access denied', 'This area is restricted to administrators.');
      router.replace('/(tabs)');
    }
  }, [session, router]);

  const [dashboard,   setDashboard]   = useState<AdminDashboard | null>(null);
  const [calls,       setCalls]       = useState<AdminCall[]>([]);
  const [emergencies, setEmergencies] = useState<AdminEmergency[]>([]);
  const [bookings,    setBookings]    = useState<AdminBooking[]>([]);

  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const fetchAll = useCallback(async (isRefresh = false) => {
    if (!isRefresh) setLoading(true);
    setError(null);
    try {
      const [dash, callList, erList, bookList] = await Promise.all([
        getAdminDashboard(),
        getAdminCalls(),
        getAdminEmergencies(),
        getAdminBookings(),
      ]);
      setDashboard(dash);
      setCalls(callList);
      setEmergencies(erList);
      setBookings(bookList);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not load dashboard.';
      setError(msg);
      // Keep previously loaded data — do not reset to empty
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void fetchAll(false);
  }, [fetchAll]));

  const activeCalls   = calls.filter((c) => ['calling', 'ringing', 'connected'].includes(c.status));
  const recentCalls   = calls.filter((c) => !['calling', 'ringing', 'connected'].includes(c.status));
  const openEr        = emergencies.filter((e) => ['searching', 'accepted', 'connected'].includes(e.status));
  const recentEr      = emergencies.filter((e) => !['searching', 'accepted', 'connected'].includes(e.status));

  const topPad = insets.top + 10;

  if (loading && !dashboard) {
    return (
      <View style={[styles.root, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { paddingTop: topPad, borderBottomColor: colors.border, backgroundColor: colors.background }]}>
          <Pressable
            onPress={() => router.back()}
            style={styles.backBtn}
            hitSlop={8}
            accessibilityLabel="Go back"
            accessibilityRole="button"
          >
            <Feather name="arrow-left" size={22} color={colors.text} />
          </Pressable>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Admin Dashboard</Text>
          <View style={{ width: 36 }} />
        </View>
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={[styles.loadingText, { color: colors.textMuted }]}>Loading dashboard…</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad, borderBottomColor: colors.border, backgroundColor: colors.background }]}>
        <Pressable
          onPress={() => router.back()}
          style={styles.backBtn}
          hitSlop={8}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <Feather name="arrow-left" size={22} color={colors.text} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Admin Dashboard</Text>
        <Pressable
          onPress={() => void fetchAll(false)}
          style={styles.backBtn}
          hitSlop={8}
          accessibilityLabel="Refresh dashboard"
          accessibilityRole="button"
        >
          <Feather name="refresh-cw" size={18} color={colors.textMuted} />
        </Pressable>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); void fetchAll(true); }}
          />
        }
      >
        {/* Error banner (non-blocking — keeps prior data visible) */}
        {!!error && (
          <View style={[styles.errorBanner, { backgroundColor: '#FEE2E2', borderColor: '#FECACA' }]}>
            <Feather name="alert-circle" size={14} color="#DC2626" />
            <Text style={styles.errorBannerText}>{error}</Text>
            <Pressable
              onPress={() => void fetchAll(false)}
              accessibilityRole="button"
              accessibilityLabel="Retry loading dashboard"
              hitSlop={8}
            >
              <Text style={styles.errorRetry}>Retry</Text>
            </Pressable>
          </View>
        )}

        {/* ── Overview ── */}
        <SectionHeader title="Overview" subtitle={dashboard ? `Updated ${fmtDate(dashboard.fetchedAt)}` : undefined} colors={colors} />
        {dashboard ? (
          <View style={styles.metricsGrid}>
            <MetricCard label="Total Users"          value={dashboard.totalUsers}               icon="users"       accentColor="#3B82F6" colors={colors} />
            <MetricCard label="Approved Interpreters" value={dashboard.approvedInterpreters}     icon="check-circle" accentColor="#10B981" colors={colors} />
            <MetricCard label="Pending Interpreters" value={dashboard.pendingInterpreters}       icon="clock"       accentColor="#F59E0B" colors={colors} />
            <MetricCard label="Active Calls"         value={dashboard.activeCalls}               icon="phone-call"  accentColor="#8B5CF6" colors={colors} />
            <MetricCard label="Open Emergencies"     value={dashboard.openEmergencyRequests + dashboard.matchedEmergencyRequests} icon="alert-triangle" accentColor="#EF4444" colors={colors} />
            <MetricCard label="Upcoming Bookings"    value={dashboard.upcomingBookings}          icon="calendar"    accentColor="#06B6D4" colors={colors} />
          </View>
        ) : (
          <Text style={[styles.emptyRow, { color: colors.textMuted }]}>Dashboard metrics unavailable</Text>
        )}

        {/* ── Interpreter Management ── */}
        <Pressable
          onPress={() => router.push('/admin/interpreters')}
          accessibilityRole="button"
          accessibilityLabel="Interpreter approvals and user roles"
          style={({ pressed }) => [
            styles.mgmtBtn,
            { backgroundColor: '#F97316' + '18', borderColor: '#F97316', opacity: pressed ? 0.75 : 1 },
          ]}
        >
          <Feather name="users" size={16} color="#F97316" />
          <Text style={[styles.mgmtBtnText, { color: '#F97316' }]}>Interpreter Approvals & User Roles</Text>
          <Feather name="chevron-right" size={14} color="#F97316" />
        </Pressable>

        {/* ── Active Calls ── */}
        <SectionHeader title="Active Calls" subtitle={`${activeCalls.length} live`} colors={colors} />
        <View style={[styles.section, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {activeCalls.length === 0
            ? <Empty label="No active calls" colors={colors} />
            : activeCalls.slice(0, 10).map((c) => <CallRow key={c.id} call={c} colors={colors} />)
          }
        </View>

        {/* ── Recent Calls ── */}
        <SectionHeader title="Recent Calls" subtitle={`Last ${Math.min(recentCalls.length, 20)}`} colors={colors} />
        <View style={[styles.section, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {recentCalls.length === 0
            ? <Empty label="No recent calls" colors={colors} />
            : recentCalls.slice(0, 20).map((c) => <CallRow key={c.id} call={c} colors={colors} />)
          }
        </View>

        {/* ── Open Emergencies ── */}
        <SectionHeader title="Open Emergencies" subtitle={`${openEr.length} active`} colors={colors} />
        <View style={[styles.section, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {openEr.length === 0
            ? <Empty label="No open emergency requests" colors={colors} />
            : openEr.map((e) => <EmergencyRow key={e.id} er={e} colors={colors} />)
          }
        </View>

        {/* ── Recent Emergencies ── */}
        <SectionHeader title="Recent Emergencies" subtitle={`Last ${Math.min(recentEr.length, 20)}`} colors={colors} />
        <View style={[styles.section, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {recentEr.length === 0
            ? <Empty label="No past emergency requests" colors={colors} />
            : recentEr.slice(0, 20).map((e) => <EmergencyRow key={e.id} er={e} colors={colors} />)
          }
        </View>

        {/* ── Bookings ── */}
        <SectionHeader title="Bookings" subtitle={`${bookings.length} shown`} colors={colors} />
        <View style={[styles.section, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {bookings.length === 0
            ? <Empty label="No bookings yet" colors={colors} />
            : bookings.slice(0, 20).map((b) => <BookingRow key={b.id} booking={b} colors={colors} />)
          }
        </View>
      </ScrollView>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root:  { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { fontSize: 14 },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 8,
  },
  backBtn:     { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700' },

  scroll: { paddingTop: 8 },

  // Error banner
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  errorBannerText: { flex: 1, fontSize: 12, color: '#DC2626' },
  errorRetry:      { fontSize: 12, fontWeight: '700', color: '#DC2626' },

  // Section header
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 8,
  },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  sectionSub:   { fontSize: 12 },

  // Metrics grid
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    gap: 8,
  },
  metricCard: {
    width: '30%',
    flexGrow: 1,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 6,
    alignItems: 'center',
  },
  metricIcon:  { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  metricValue: { fontSize: 22, fontWeight: '800' },
  metricLabel: { fontSize: 10, fontWeight: '600', textAlign: 'center' },

  // Management button
  mgmtBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginTop: 16,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  mgmtBtnText: { flex: 1, fontSize: 14, fontWeight: '600' },

  // List sections
  section: {
    marginHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },

  // Row
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    padding: 12,
  },
  rowLeft:     { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  rowBody:     { flex: 1, gap: 2 },
  rowTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowTitle:    { fontSize: 13, fontWeight: '600', flex: 1 },
  rowSub:      { fontSize: 11, lineHeight: 15 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 4, flexShrink: 0 },

  openBadge:     { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  openBadgeText: { fontSize: 9, fontWeight: '800' },

  emptyRow: { padding: 16, fontSize: 13, textAlign: 'center' },
});
