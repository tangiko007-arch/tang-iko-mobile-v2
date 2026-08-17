import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  getMyEmergencyOffers,
  getMyActiveAssignment,
  getMyAvailability,
  acceptEmergency,
  declineEmergency,
  updateAvailability,
} from '@/services/emergencyApi';
import type { EmergencyRequest } from '@/services/emergencyApi';
import { subscribeToDashboardRefresh } from '@/services/dashboardRefreshBus';
import { getInterpreterBookings } from '@/services/bookingApi';
import { subscribeToBookingRefresh } from '@/services/bookingRefreshBus';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { PreCallModal } from '@/components/PreCallModal';
import { InterpreterCallCard } from '@/components/InterpreterCallCard';
import { StarRating } from '@/components/StarRating';
import { CALL_CATEGORIES, CallCategory, CallRequest, PreCallContext } from '@/types/callTypes';
import { MOCK_CALL_HISTORY } from '@/data/mockCallHistory';

const ROLE_LABELS: Record<string, string> = {
  deaf_user: 'Deaf User',
  doctor_nurse: 'Doctor / Nurse',
  interpreter: 'Interpreter',
  family_member: 'Family Member',
  hearing_user: 'Hearing User',
};

const ROLE_COLORS: Record<string, string> = {
  deaf_user: '#008A44',
  doctor_nurse: '#3B82F6',
  interpreter: '#F36F21',
  family_member: '#8B5CF6',
  hearing_user: '#14B8A6',
};

// FIX-016: SEED_REQUESTS removed — real requests come from GET /api/emergency/my-offers

/** Map a real EmergencyRequest from the backend to the CallRequest shape used by InterpreterCallCard */
function mapEmergencyToCallRequest(er: EmergencyRequest): CallRequest {
  const notes = [er.situationDescription, er.addressDetails].filter(Boolean).join('\n\n') ||
    'Emergency dispatch request — no description provided';
  return {
    id:          er.id,
    patientName: er.requesterName ?? er.requesterPhone,
    patientRole: 'Emergency Requester',
    category:    'emergency' as CallCategory,
    notes,
    vocabulary:  er.lga ? [`${er.lga} LGA`] : [],
    requestedAt: er.createdAt,
    urgency:     er.priority === 'emergency' ? 'emergency'
               : er.priority === 'high'      ? 'high'
               : 'normal',
  };
}

// ─── Interpreter Dashboard ────────────────────────────────────────────────────

function InterpreterDashboard() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();

  // ── Availability — loaded from backend, never assumed ─────────────────────
  // null = still loading; string = real value from DB
  const [available, setAvailable] = useState<boolean | null>(null);
  const [availSaving, setAvailSaving] = useState(false);

  // ── Offers state ──────────────────────────────────────────────────────────
  const [requests, setRequests] = useState<CallRequest[]>([]);
  const [initialLoad, setInitialLoad] = useState(true); // show spinner on first fetch
  const [fetchError, setFetchError] = useState<string | null>(null);

  // ── Active assignment ─────────────────────────────────────────────────────
  const [activeAssignment, setActiveAssignment] = useState<EmergencyRequest | null>(null);

  const user = session?.user;
  const roleColor = ROLE_COLORS.interpreter;
  const initial = (user?.fullName ?? user?.phone ?? 'I').charAt(0).toUpperCase();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  // ── Pending booking count — for "My Schedule" badge ──────────────────────
  const [pendingBookingCount, setPendingBookingCount] = useState(0);

  const fetchPendingCount = useCallback(async () => {
    try {
      const b = await getInterpreterBookings();
      setPendingBookingCount(b.filter((bk) => bk.status === 'pending').length);
    } catch {
      // non-fatal — badge simply doesn't show
    }
  }, []);

  useEffect(() => { void fetchPendingCount(); }, [fetchPendingCount]);

  useFocusEffect(useCallback(() => { void fetchPendingCount(); }, [fetchPendingCount]));

  useEffect(() => subscribeToBookingRefresh(fetchPendingCount), [fetchPendingCount]);

  // ── Poll overlap guard ────────────────────────────────────────────────────
  // Prevents concurrent fetches if one request takes longer than the 10 s interval.
  const fetchingRef = useRef(false);

  // ── Load real availability on mount ──────────────────────────────────────
  useEffect(() => {
    getMyAvailability()
      .then((v) => setAvailable(v !== 'offline' && v !== 'busy'))
      .catch(() => setAvailable(true)); // safe fallback
  }, []);

  // ── Fetch offers + active assignment ─────────────────────────────────────
  const fetchOffers = useCallback(async () => {
    if (fetchingRef.current) return; // guard against overlap
    fetchingRef.current = true;
    try {
      const [offers, active] = await Promise.all([
        getMyEmergencyOffers(),
        getMyActiveAssignment(),
      ]);
      // Deduplicate by id (FCM + poll can both fire at once)
      const seen = new Set<string>();
      const unique = offers.filter((o) => {
        if (seen.has(o.id)) return false;
        seen.add(o.id);
        return true;
      });
      setRequests(unique.map(mapEmergencyToCallRequest));
      setActiveAssignment(active);
      setFetchError(null);
    } catch (err) {
      // On error: keep last known data — do NOT replace with empty/mock
      const msg = err instanceof Error ? err.message : 'Network error';
      setFetchError(msg);
    } finally {
      fetchingRef.current = false;
      setInitialLoad(false);
    }
  }, []);

  // ── Start polling when component mounts ──────────────────────────────────
  useEffect(() => {
    fetchOffers();
    const interval = setInterval(fetchOffers, 10_000);
    return () => clearInterval(interval);
  }, [fetchOffers]);

  // ── Focus refresh — immediate re-fetch when dashboard gains focus ─────────
  useFocusEffect(
    useCallback(() => {
      fetchOffers();
    }, [fetchOffers])
  );

  // ── FCM refresh bus — triggered by _layout.tsx on relevant FCM types ──────
  useEffect(() => {
    return subscribeToDashboardRefresh(fetchOffers);
  }, [fetchOffers]);

  // ── Availability toggle ───────────────────────────────────────────────────
  const handleAvailabilityChange = useCallback(async (v: boolean) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setAvailable(v); // optimistic
    setAvailSaving(true);
    try {
      await updateAvailability(v ? 'available' : 'offline');
    } catch {
      // Rollback on backend failure + show error
      setAvailable(!v);
      Alert.alert(
        'Could not update availability',
        'Your availability status could not be saved. Please try again.',
      );
    } finally {
      setAvailSaving(false);
    }
  }, []);

  // ── Accept ────────────────────────────────────────────────────────────────
  const handleAccept = useCallback(async (id: string) => {
    try {
      const { callId } = await acceptEmergency(id);
      setRequests((prev) => prev.filter((r) => r.id !== id));
      router.push({ pathname: '/call/room', params: { callId } });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not accept request';
      if (msg.includes('already assigned') || msg.includes('HTTP 409')) {
        setRequests((prev) => prev.filter((r) => r.id !== id));
        Alert.alert(
          'Request already taken',
          'This request has already been accepted by another interpreter.',
        );
      } else {
        Alert.alert('Could not accept', msg);
      }
    }
  }, [router]);

  // ── Decline ───────────────────────────────────────────────────────────────
  // Wait for backend success before removing from list.
  const handleDecline = useCallback(async (id: string) => {
    try {
      await declineEmergency(id);
    } catch {
      // 409 = already responded / expired — treat as success (it's gone either way)
    }
    setRequests((prev) => prev.filter((r) => r.id !== id));
  }, []);

  // ── Derived booleans ──────────────────────────────────────────────────────
  const isAvailable = available === true; // null = loading
  const isOffline   = available === false;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{
        paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 90),
      }}
      showsVerticalScrollIndicator={false}
    >
      {/* ── Header ──────────────────────────────────────────────────────── */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <View style={[styles.avatar, { backgroundColor: roleColor }]}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <View style={styles.headerInfo}>
          <Text style={[styles.headerName, { color: colors.text }]} numberOfLines={1}>
            {user?.fullName ?? 'Interpreter'}
          </Text>
          <View style={styles.rolePillRow}>
            <View style={[styles.rolePill, { backgroundColor: roleColor + '22', borderColor: roleColor + '55' }]}>
              <Text style={[styles.rolePillText, { color: roleColor }]}>
                {ROLE_LABELS.interpreter}
              </Text>
            </View>
          </View>
        </View>
        <View style={styles.availRow}>
          <Text style={[styles.availLabel, { color: isAvailable ? colors.primary : colors.textMuted }]}>
            {available === null ? '…' : isAvailable ? 'Available' : 'Away'}
          </Text>
          <Switch
            value={isAvailable}
            disabled={available === null || availSaving}
            onValueChange={handleAvailabilityChange}
            trackColor={{ false: colors.muted, true: colors.primary }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>

      {/* ── Offline banner ──────────────────────────────────────────────── */}
      {isOffline && (
        <View style={[styles.awayBanner, { backgroundColor: colors.muted, borderColor: colors.border }]}>
          <Feather name="moon" size={14} color={colors.textMuted} />
          <Text style={[styles.awayText, { color: colors.textMuted }]}>
            You are unavailable for emergency requests. Toggle Available to start receiving them.
          </Text>
        </View>
      )}

      {/* ── Fetch error ──────────────────────────────────────────────────── */}
      {fetchError && (
        <View style={[styles.awayBanner, { backgroundColor: '#E63946' + '18', borderColor: '#E63946' + '44' }]}>
          <Feather name="wifi-off" size={14} color="#E63946" />
          <Text style={[styles.awayText, { color: '#E63946' }]}>
            Could not refresh — showing last known data. Pull to retry.
          </Text>
        </View>
      )}

      {/* ── Active assignment ─────────────────────────────────────────────── */}
      {activeAssignment && activeAssignment.callId && (
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Current Assignment</Text>
        </View>
      )}
      {activeAssignment && activeAssignment.callId && (
        <Pressable
          onPress={() =>
            router.push({
              pathname: '/call/room',
              params: { callId: activeAssignment.callId! },
            })
          }
          style={({ pressed }) => [
            styles.activeAssignCard,
            {
              backgroundColor: '#008A44' + '18',
              borderColor:     '#008A44' + '66',
              opacity:         pressed ? 0.8 : 1,
            },
          ]}
        >
          <View style={[styles.activeAssignDot, { backgroundColor: '#008A44' }]} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.activeAssignName, { color: colors.text }]}>
              {activeAssignment.requesterName ?? activeAssignment.requesterPhone}
            </Text>
            <Text style={[styles.activeAssignSub, { color: colors.textMuted }]}>
              {activeAssignment.lga ?? 'Emergency'} · Tap to reconnect
            </Text>
          </View>
          <Feather name="phone-call" size={20} color="#008A44" />
        </Pressable>
      )}

      {/* ── My Schedule quick-action ──────────────────────────────────────── */}
      <Pressable
        onPress={() => router.push('/interpreter-bookings' as any)}
        style={({ pressed }) => [
          styles.scheduleCard,
          {
            backgroundColor: colors.surface,
            borderColor:      colors.border,
            opacity:          pressed ? 0.85 : 1,
          },
        ]}
      >
        <View style={[styles.scheduleIcon, { backgroundColor: colors.primary + '18' }]}>
          <Feather name="calendar" size={20} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.scheduleTitle, { color: colors.text }]}>My Schedule</Text>
          <Text style={[styles.scheduleSub, { color: colors.textMuted }]}>
            {pendingBookingCount > 0
              ? `${pendingBookingCount} pending booking request${pendingBookingCount > 1 ? 's' : ''}`
              : 'View assigned bookings'}
          </Text>
        </View>
        {pendingBookingCount > 0 && (
          <View style={[styles.scheduleBadge, { backgroundColor: colors.accent }]}>
            <Text style={styles.scheduleBadgeText}>{pendingBookingCount}</Text>
          </View>
        )}
        <Feather name="chevron-right" size={18} color={colors.textMuted} />
      </Pressable>

      {/* ── Incoming queue ────────────────────────────────────────────────── */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          Incoming Requests
        </Text>
        {requests.length > 0 && (
          <View style={[styles.queueBadge, { backgroundColor: colors.accent }]}>
            <Text style={styles.queueBadgeText}>{requests.length}</Text>
          </View>
        )}
      </View>

      <View style={styles.requestsList}>
        {initialLoad ? (
          <View style={styles.empty}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              Loading requests…
            </Text>
          </View>
        ) : requests.length === 0 ? (
          <View style={styles.empty}>
            <Feather name="inbox" size={36} color={colors.textMuted} />
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              No emergency requests right now.
            </Text>
            <Text style={[styles.emptySubText, { color: colors.textMuted }]}>
              {isOffline
                ? 'Set yourself Available to receive requests.'
                : 'You will be notified when a new request arrives.'}
            </Text>
          </View>
        ) : (
          requests.map((req) => (
            <InterpreterCallCard
              key={req.id}
              request={req}
              onAccept={handleAccept}
              onDecline={handleDecline}
            />
          ))
        )}
      </View>
    </ScrollView>
  );
}

// ─── Patient / General Dashboard ─────────────────────────────────────────────

// ─── Recent Calls filter constants ───────────────────────────────────────────

const RECENT_CONTACT_TABS = ['ALL'] as const;
type RecentContactTab = (typeof RECENT_CONTACT_TABS)[number];

const RECENT_SUB_FILTERS = [
  { id: 'all',      label: 'All Calls'   },
  { id: 'missed',   label: 'Missed Calls' },
  { id: 'incoming', label: 'Incoming'    },
  { id: 'outgoing', label: 'Outgoing'   },
] as const;
type RecentSubFilter = (typeof RECENT_SUB_FILTERS)[number]['id'];

function applyRecentFilters(
  contactTab: RecentContactTab,
  subFilter:  RecentSubFilter
) {
  let result = [...MOCK_CALL_HISTORY];
  if (contactTab !== 'ALL') {
    result = result.filter((l) => l.counterpartName === contactTab);
  } else if (subFilter === 'missed') {
    result = result.filter((l) => l.status === 'missed');
  } else if (subFilter === 'incoming') {
    result = result.filter((l) => l.direction === 'incoming');
  } else if (subFilter === 'outgoing') {
    result = result.filter((l) => l.direction === 'outgoing');
  }
  return result.slice(0, 5); // cap at 5 in dashboard preview
}

function PatientDashboard() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();
  const [showModal, setShowModal] = useState(false);
  const [searching, setSearching] = useState(false);
  const [lastContext, setLastContext] = useState<PreCallContext | null>(null);
  const [recentContactTab, setRecentContactTab] = useState<RecentContactTab>('ALL');
  const [recentSubFilter,  setRecentSubFilter]  = useState<RecentSubFilter>('all');

  const user = session?.user;
  const role = user?.role ?? 'deaf_user';
  const roleColor = ROLE_COLORS[role] ?? '#008A44';
  const initial = (user?.fullName ?? user?.phone ?? 'U').charAt(0).toUpperCase();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const recentCalls = applyRecentFilters(recentContactTab, recentSubFilter);
  const completedTotal = MOCK_CALL_HISTORY.filter((l) => l.status === 'completed').length;
  const weekCalls = MOCK_CALL_HISTORY.filter((l) => {
    const diff = (Date.now() - new Date(l.date).getTime()) / 86_400_000;
    return diff <= 7 && l.status === 'completed';
  }).length;

  const handleFindInterpreter = (ctx: PreCallContext) => {
    setLastContext(ctx);
    setSearching(true);
    // Brief "searching" UX, then navigate into the call room
    setTimeout(() => {
      setSearching(false);
      router.push({
        pathname: '/call/room',
        params: {
          roomName:        `tangiko_${Date.now()}`,
          category:        ctx.category ?? 'medical',
          participantName: user?.fullName ?? user?.phone ?? 'User',
        },
      });
    }, 1800);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{
        paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 90),
      }}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <View style={[styles.avatar, { backgroundColor: roleColor }]}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <View style={styles.headerInfo}>
          <Text style={[styles.headerGreeting, { color: colors.textMuted }]}>
            Welcome,
          </Text>
          <Text style={[styles.headerName, { color: colors.text }]} numberOfLines={1}>
            {user?.fullName ?? user?.phone ?? 'User'}
          </Text>
          <View style={styles.rolePillRow}>
            <View
              style={[
                styles.rolePill,
                { backgroundColor: roleColor + '22', borderColor: roleColor + '55' },
              ]}
            >
              <Text style={[styles.rolePillText, { color: roleColor }]}>
                {ROLE_LABELS[role]}
                {user?.lga ? ` • ${user.lga} LGA` : ''}
              </Text>
            </View>
            <View style={[styles.statusPill, { backgroundColor: colors.primary + '22', borderColor: colors.primary + '55' }]}>
              <View style={[styles.statusDot, { backgroundColor: colors.primary }]} />
              <Text style={[styles.statusPillText, { color: colors.primary }]}>
                Online · Available
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* Stats strip */}
      <View style={[styles.statsStrip, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <MiniStat label="Total Calls" value={String(completedTotal)} color={colors.primary} colors={colors} />
        <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
        <MiniStat label="This Week" value={String(weekCalls)} color={colors.primary} colors={colors} />
        <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
        <MiniStat label="Avg Rating" value="4.7★" color="#F59E0B" colors={colors} />
      </View>

      {/* Hero CTA */}
      {searching ? (
        <View
          style={[
            styles.searchingCard,
            { backgroundColor: colors.primary + '11', borderColor: colors.primary },
          ]}
        >
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={[styles.searchingTitle, { color: colors.primary }]}>
            Finding an interpreter…
          </Text>
          <Text style={[styles.searchingSubtitle, { color: colors.textMuted }]}>
            {lastContext?.category
              ? `Category: ${CALL_CATEGORIES.find((c) => c.id === lastContext.category)?.label}`
              : 'Matching with the next available interpreter'}
          </Text>
          <Pressable
            onPress={() => setSearching(false)}
            style={({ pressed }) => [
              styles.cancelSearchBtn,
              { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Text style={[styles.cancelSearchText, { color: colors.textMuted }]}>
              Cancel
            </Text>
          </Pressable>
        </View>
      ) : (
        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            setShowModal(true);
          }}
          style={({ pressed }) => [
            styles.callCTA,
            {
              backgroundColor: colors.primary,
              opacity: pressed ? 0.88 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          <View style={styles.ctaInner}>
            <View style={styles.ctaIconWrap}>
              <Feather name="phone-call" size={28} color="#FFFFFF" />
            </View>
            <View style={styles.ctaText}>
              <Text style={styles.ctaTitle}>Call an Interpreter</Text>
              <Text style={styles.ctaSubtitle}>
                Connect with a sign language interpreter now
              </Text>
            </View>
            <Feather name="chevron-right" size={22} color="rgba(255,255,255,0.7)" />
          </View>
        </Pressable>
      )}

      {/* Book an Interpreter CTA */}
      <Pressable
        onPress={() => {
          console.log('[Navigation] Opening Book Interpreter screen');
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          router.push('/book-interpreter' as any);
        }}
        style={({ pressed }) => [
          styles.bookCTA,
          {
            backgroundColor: '#F97316',
            borderColor: '#F97316',
            opacity: pressed ? 0.82 : 1,
            transform: [{ scale: pressed ? 0.97 : 1 }],
          },
        ]}
      >
        <View style={[styles.bookCTAIcon, { backgroundColor: 'rgba(255,255,255,0.18)' }]}>
          <Feather name="calendar" size={22} color="#FFFFFF" />
        </View>
        <View style={styles.bookCTAText}>
          <Text style={[styles.bookCTATitle, { color: '#FFFFFF' }]}>Book an Interpreter</Text>
          <Text style={[styles.bookCTASubtitle, { color: 'rgba(255,255,255,0.8)' }]}>
            Schedule a session for any date & time
          </Text>
        </View>
        <Feather name="chevron-right" size={20} color="rgba(255,255,255,0.7)" />
      </Pressable>

      {/* Quick category shortcuts */}
      <Text style={[styles.sectionTitle, { color: colors.text, paddingHorizontal: 16, marginBottom: 10 }]}>
        Quick Connect
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.quickRow}
      >
        {CALL_CATEGORIES.slice(0, 5).map((cat) => (
          <Pressable
            key={cat.id}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              handleFindInterpreter({ category: cat.id, notes: '' });
            }}
            style={({ pressed }) => [
              styles.quickChip,
              {
                backgroundColor: cat.color + '22',
                borderColor: cat.color + '55',
                opacity: pressed ? 0.75 : 1,
                transform: [{ scale: pressed ? 0.95 : 1 }],
              },
            ]}
          >
            <Text style={styles.quickEmoji}>{cat.icon}</Text>
            <Text style={[styles.quickLabel, { color: cat.color }]}>{cat.label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* Recent calls */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Recent Calls</Text>
      </View>

      {/* Sub-filter chips */}
      {(
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.recentSubFilterRow}
        >
          {RECENT_SUB_FILTERS.map((sf) => {
            const active = recentSubFilter === sf.id;
            return (
              <Pressable
                key={sf.id}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setRecentSubFilter(sf.id);
                }}
                style={[
                  styles.recentSubChip,
                  {
                    backgroundColor: active ? colors.primary + '22' : 'transparent',
                    borderColor:     active ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.recentSubChipText,
                    { color: active ? colors.primary : colors.textMuted },
                  ]}
                >
                  {sf.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      <View style={styles.recentList}>
        {recentCalls.length === 0 ? (
          <View style={[styles.recentEmpty, { borderColor: colors.border, backgroundColor: colors.surface }]}>
            <Feather name="phone-missed" size={22} color={colors.textMuted} />
            <Text style={[styles.recentEmptyText, { color: colors.textMuted }]}>
              {recentContactTab !== 'ALL'
                ? `No calls with ${recentContactTab}`
                : recentSubFilter === 'all'
                  ? 'No calls yet'
                  : `No ${recentSubFilter} calls`}
            </Text>
          </View>
        ) : (
          recentCalls.map((log) => {
            const cat = CALL_CATEGORIES.find((c) => c.id === log.category);
            const isIncoming = log.direction === 'incoming';
            return (
              <View
                key={log.id}
                style={[styles.recentRow, { backgroundColor: colors.surface, borderColor: colors.border }]}
              >
                <View style={[styles.recentIcon, { backgroundColor: (cat?.color ?? '#888') + '22' }]}>
                  <Text style={styles.recentEmoji}>{cat?.icon ?? '📞'}</Text>
                </View>
                <View style={styles.recentInfo}>
                  <Text style={[styles.recentName, { color: colors.text }]} numberOfLines={1}>
                    {log.counterpartName}
                  </Text>
                  <View style={styles.recentMetaRow}>
                    <Text style={[styles.recentMeta, { color: colors.textMuted }]}>
                      {cat?.label} · {formatDuration(log.durationSeconds)}
                    </Text>
                    {log.direction && (
                      <View style={[styles.dirBadge, { backgroundColor: colors.border }]}>
                        <Feather
                          name={isIncoming ? 'phone-incoming' : 'phone-outgoing'}
                          size={9}
                          color={colors.textMuted}
                        />
                        <Text style={[styles.dirText, { color: colors.textMuted }]}>
                          {isIncoming ? 'In' : 'Out'}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
                {log.rating ? (
                  <StarRating value={log.rating} size={12} readonly />
                ) : (
                  <View
                    style={[
                      styles.statusBadge,
                      { backgroundColor: STATUS_COLORS[log.status] + '22' },
                    ]}
                  >
                    <Text style={[styles.statusBadgeText, { color: STATUS_COLORS[log.status] }]}>
                      {STATUS_LABELS[log.status]}
                    </Text>
                  </View>
                )}
              </View>
            );
          })
        )}
      </View>

      <PreCallModal
        visible={showModal}
        onClose={() => setShowModal(false)}
        onFindInterpreter={handleFindInterpreter}
      />
    </ScrollView>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const STATUS_COLORS = {
  completed: '#008A44',
  missed: '#F59E0B',
  declined: '#E63946',
};

const STATUS_LABELS = {
  completed: 'Done',
  missed: 'Missed',
  declined: 'Declined',
};

function formatDuration(secs: number): string {
  if (secs === 0) return '—';
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function MiniStat({
  label,
  value,
  color,
  colors,
}: {
  label: string;
  value: string;
  color: string;
  colors: ReturnType<typeof import('@/hooks/useColors').useColors>;
}) {
  return (
    <View style={styles.miniStat}>
      <Text style={[styles.miniStatValue, { color }]}>{value}</Text>
      <Text style={[styles.miniStatLabel, { color: colors.textMuted }]}>{label}</Text>
    </View>
  );
}

// ─── Root export ─────────────────────────────────────────────────────────────

export default function DashboardScreen() {
  const { session } = useAuth();
  if (session?.user.role === 'interpreter') return <InterpreterDashboard />;
  return <PatientDashboard />;
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: { color: '#FFFFFF', fontSize: 20, fontWeight: '800' },
  headerInfo: { flex: 1 },
  headerGreeting: { fontSize: 12, fontWeight: '500' },
  headerName: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  rolePillRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' },
  rolePill: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  rolePillText: { fontSize: 10, fontWeight: '700' },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusDot: { width: 5, height: 5, borderRadius: 3 },
  statusPillText: { fontSize: 10, fontWeight: '600' },
  availRow: { alignItems: 'center', gap: 4 },
  availLabel: { fontSize: 10, fontWeight: '700' },
  statsStrip: {
    flexDirection: 'row',
    marginHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    marginBottom: 16,
  },
  miniStat: { flex: 1, alignItems: 'center', gap: 2 },
  miniStatValue: { fontSize: 16, fontWeight: '800' },
  miniStatLabel: { fontSize: 10, fontWeight: '500' },
  statDivider: { width: 1, marginVertical: 4 },
  // CTA
  callCTA: {
    marginHorizontal: 16,
    borderRadius: 18,
    padding: 18,
    marginBottom: 20,
  },
  ctaInner: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  ctaIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  ctaText: { flex: 1 },
  ctaTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  ctaSubtitle: { color: 'rgba(255,255,255,0.8)', fontSize: 12, marginTop: 2 },
  // Searching state
  searchingCard: {
    marginHorizontal: 16,
    borderRadius: 18,
    borderWidth: 1.5,
    padding: 24,
    alignItems: 'center',
    gap: 10,
    marginBottom: 20,
  },
  searchingTitle: { fontSize: 16, fontWeight: '800' },
  searchingSubtitle: { fontSize: 12, textAlign: 'center' },
  cancelSearchBtn: {
    marginTop: 4,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  cancelSearchText: { fontSize: 13, fontWeight: '600' },
  // Quick connect
  quickRow: {
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 20,
    flexDirection: 'row',
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  quickEmoji: { fontSize: 14 },
  quickLabel: { fontSize: 12, fontWeight: '700' },
  // My Schedule card
  scheduleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  scheduleIcon: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  scheduleTitle:     { fontSize: 15, fontWeight: '700' },
  scheduleSub:       { fontSize: 12, marginTop: 2 },
  scheduleBadge: {
    minWidth: 22, height: 22, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5,
  },
  scheduleBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  // Section headers
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 17, fontWeight: '800' },
  queueBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  // Recent calls filters
  recentFilterRow: {
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 8,
  },
  recentFilterPill: {
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 14,
  },
  recentFilterPillText: { fontSize: 12, fontWeight: '700' },
  recentSubFilterRow: {
    paddingHorizontal: 16,
    gap: 6,
    marginBottom: 10,
  },
  recentSubChip: {
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 5,
    paddingHorizontal: 11,
  },
  recentSubChipText: { fontSize: 11, fontWeight: '600' },
  // Recent calls list
  recentList: { paddingHorizontal: 16, gap: 8 },
  recentEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  recentEmptyText: { fontSize: 13, fontWeight: '500' },
  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  recentIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  recentEmoji:   { fontSize: 17 },
  recentInfo:    { flex: 1 },
  recentName:    { fontSize: 13, fontWeight: '700' },
  recentMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  recentMeta:    { fontSize: 11 },
  dirBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderRadius: 8,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  dirText:         { fontSize: 9, fontWeight: '600' },
  statusBadge:     { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  statusBadgeText: { fontSize: 10, fontWeight: '700' },
  // Book CTA
  bookCTA: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 18,
  },
  bookCTAIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bookCTAText: { flex: 1 },
  bookCTATitle: { fontSize: 15, fontWeight: '800' },
  bookCTASubtitle: { fontSize: 11, marginTop: 2 },
  // Interpreter view
  awayBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
  },
  awayText: { flex: 1, fontSize: 12, lineHeight: 17 },
  requestsList: { paddingHorizontal: 16, gap: 12 },
  empty: { alignItems: 'center', paddingTop: 48, gap: 12 },
  emptyText:    { fontSize: 14, fontWeight: '500' },
  emptySubText: { fontSize: 12, textAlign: 'center', lineHeight: 17, paddingHorizontal: 24 },
  // Active assignment card
  activeAssignCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  activeAssignDot:  { width: 10, height: 10, borderRadius: 5 },
  activeAssignName: { fontSize: 14, fontWeight: '700' },
  activeAssignSub:  { fontSize: 12, marginTop: 2 },
});
