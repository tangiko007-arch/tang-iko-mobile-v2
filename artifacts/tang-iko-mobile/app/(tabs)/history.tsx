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
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import {
  CallHistoryItem,
  CallType,
  createCall,
  getCallHistory,
} from '@/services/callApi';

// ─── Status config ────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<
  string,
  { label: string; color: string }
> = {
  completed: { label: 'Completed', color: '#008A44' },
  missed:    { label: 'Missed',    color: '#F59E0B' },
  declined:  { label: 'Declined',  color: '#E63946' },
  cancelled: { label: 'Cancelled', color: '#64748B' },
  failed:    { label: 'Failed',    color: '#DC2626' },
};

const DEFAULT_STATUS = { label: 'Unknown', color: '#94A3B8' };

// ─── Sub-filter types ─────────────────────────────────────────────────────────

const SUB_FILTERS = [
  { id: 'all',      label: 'All Calls' },
  { id: 'missed',   label: 'Missed' },
  { id: 'incoming', label: 'Incoming' },
  { id: 'outgoing', label: 'Outgoing' },
] as const;
type SubFilter = (typeof SUB_FILTERS)[number]['id'];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatDuration(secs: number | null): string {
  if (secs == null || secs <= 0) return '';
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatDate(iso: string): string {
  const d    = new Date(iso);
  const now  = new Date();
  const diff = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (diff === 0) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (diff === 1) return 'Yesterday';
  if (diff < 7)   return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function formatFullDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString([], {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

/**
 * Returns the display name(s) for the other participants.
 * For 1-to-1: the other person's name.
 * For group:  "Name1, Name2 +N"
 */
function formatCounterparts(item: CallHistoryItem, myUserId: string): string {
  const others = item.participants.filter((p) => p.userId !== myUserId);
  if (others.length === 0) return 'Unknown';

  const nameOf = (p: (typeof others)[0]) =>
    p.fullName?.trim() || p.phone || 'Unknown';

  if (others.length === 1) return nameOf(others[0]);

  const shown   = others.slice(0, 2).map(nameOf).join(', ');
  const surplus = others.length - 2;
  return surplus > 0 ? `${shown} +${surplus}` : shown;
}

/**
 * For a 1-to-1 call, returns the other participant's userId.
 * For group calls, returns null (callback deferred).
 */
function getOtherUserId(item: CallHistoryItem, myUserId: string): string | null {
  const others = item.participants.filter((p) => p.userId !== myUserId);
  return others.length === 1 ? others[0].userId : null;
}

function applySubFilter(items: CallHistoryItem[], sub: SubFilter): CallHistoryItem[] {
  if (sub === 'all')      return items;
  if (sub === 'missed')   return items.filter((i) => i.effectiveStatus === 'missed');
  if (sub === 'incoming') return items.filter((i) => i.direction === 'incoming');
  if (sub === 'outgoing') return items.filter((i) => i.direction === 'outgoing');
  return items;
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function HistoryScreen() {
  const colors    = useColors();
  const insets    = useSafeAreaInsets();
  const router    = useRouter();
  const { session } = useAuth();
  const myUserId  = session?.user.id ?? '';

  const topPad    = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const [items,      setItems]      = useState<CallHistoryItem[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [subFilter,  setSubFilter]  = useState<SubFilter>('all');
  const [detail,     setDetail]     = useState<CallHistoryItem | null>(null);
  const [calling,    setCalling]    = useState(false);

  // ── Load ─────────────────────────────────────────────────────────────────

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else            setLoading(true);
    setError(null);
    try {
      const data = await getCallHistory();
      setItems(data);
    } catch (e: unknown) {
      // Keep existing data on error; show message.
      setError(e instanceof Error ? e.message : 'Failed to load call history.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Reload whenever the tab gains focus (so a just-completed call appears).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // ── Derived ───────────────────────────────────────────────────────────────

  const visible   = applySubFilter(items, subFilter);
  const completed = items.filter((i) => i.effectiveStatus === 'completed').length;
  const missed    = items.filter((i) => i.effectiveStatus === 'missed').length;

  // ── Callback ──────────────────────────────────────────────────────────────

  const handleCallback = async (callType: CallType) => {
    if (!detail) return;
    const otherId = getOtherUserId(detail, myUserId);
    if (!otherId) return;
    setCalling(true);
    try {
      const call = await createCall(callType, [otherId]);
      setDetail(null);
      router.push({ pathname: '/call/room', params: { callId: call.id } });
    } catch {
      setCalling(false);
    }
  };

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>

      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Call History</Text>
      </View>

      {/* Stats row */}
      <View style={[styles.statsRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <StatCell label="Completed" value={completed} color="#008A44" />
        <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
        <StatCell label="Missed" value={missed} color="#F59E0B" />
        <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
        <StatCell label="Total" value={items.length} color={colors.primary} />
      </View>

      {/* Sub-filter chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.subFilterRow}
      >
        {SUB_FILTERS.map((sf) => {
          const active = subFilter === sf.id;
          return (
            <Pressable
              key={sf.id}
              onPress={() => setSubFilter(sf.id)}
              accessibilityRole="button"
              accessibilityLabel={sf.label}
              accessibilityState={{ selected: active }}
              style={[
                styles.subFilterChip,
                {
                  backgroundColor: active ? colors.primary + '22' : 'transparent',
                  borderColor:     active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text style={[styles.subFilterText, { color: active ? colors.primary : colors.textMuted }]}>
                {sf.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Loading spinner (first load only) */}
      {loading && (
        <View style={styles.centred}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}

      {/* Error banner — keeps existing rows visible */}
      {error && (
        <Pressable
          style={[styles.errorBanner, { backgroundColor: '#E6394618', borderColor: '#E6394644' }]}
          onPress={() => load()}
          accessibilityRole="button"
          accessibilityLabel={`Error: ${error}. Tap to retry.`}
        >
          <Feather name="alert-circle" size={14} color="#E63946" />
          <Text style={styles.errorText}>{error}</Text>
          <Text style={[styles.errorRetry, { color: colors.primary }]}>Retry</Text>
        </Pressable>
      )}

      {/* Call list */}
      {!loading && (
        <FlatList
          data={visible}
          keyExtractor={(item) => item.callId}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.list,
            { paddingBottom: bottomPad + (Platform.OS === 'web' ? 34 : 90) },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => load(true)}
              tintColor={colors.primary}
            />
          }
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
          )}
          ListEmptyComponent={() => (
            <View style={styles.empty}>
              <Feather name="phone-missed" size={36} color={colors.textMuted} />
              <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                {subFilter === 'all' ? 'No calls yet' : `No ${subFilter} calls`}
              </Text>
            </View>
          )}
          renderItem={({ item }) => {
            const st     = STATUS_CONFIG[item.effectiveStatus] ?? DEFAULT_STATUS;
            const isIn   = item.direction === 'incoming';
            const dur    = formatDuration(item.durationSeconds);
            const names  = formatCounterparts(item, myUserId);

            const a11yLabel = [
              names,
              `${isIn ? 'incoming' : 'outgoing'} ${item.callType === 'video' ? 'video' : 'audio'} call`,
              st.label,
              formatDate(item.createdAt),
              dur ? `duration ${dur}` : null,
              item.hasTranscript ? 'transcript saved' : null,
            ].filter(Boolean).join(', ');
            return (
              <Pressable
                onPress={() => setDetail(item)}
                accessibilityRole="button"
                accessibilityLabel={a11yLabel}
                accessibilityHint="Tap to see call details"
                style={({ pressed }) => [
                  styles.logRow,
                  { backgroundColor: colors.surface, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                {/* Call type icon */}
                <View style={[styles.iconBubble, { backgroundColor: colors.primary + '22' }]}>
                  <Feather
                    name={item.callType === 'video' ? 'video' : 'phone'}
                    size={18}
                    color={colors.primary}
                  />
                </View>

                {/* Info */}
                <View style={styles.logInfo}>
                  {/* Top row: name + date */}
                  <View style={styles.logTopRow}>
                    <Text style={[styles.logName, { color: colors.text }]} numberOfLines={1}>
                      {names}
                    </Text>
                    <Text style={[styles.logDate, { color: colors.textMuted }]}>
                      {formatDate(item.createdAt)}
                    </Text>
                  </View>

                  {/* Mid row: status pill + direction + duration + transcript */}
                  <View style={styles.logMidRow}>
                    <View style={[styles.statusPill, { backgroundColor: st.color + '22', borderColor: st.color + '55' }]}>
                      <Text style={[styles.statusText, { color: st.color }]}>{st.label}</Text>
                    </View>

                    <View style={[styles.dirBadge, { backgroundColor: colors.border }]}>
                      <Feather
                        name={isIn ? 'phone-incoming' : 'phone-outgoing'}
                        size={9}
                        color={colors.textMuted}
                      />
                      <Text style={[styles.dirText, { color: colors.textMuted }]}>
                        {isIn ? 'In' : 'Out'}
                      </Text>
                    </View>

                    <View style={[styles.typeBadge, { backgroundColor: colors.border }]}>
                      <Feather
                        name={item.callType === 'video' ? 'video' : 'phone'}
                        size={9}
                        color={colors.textMuted}
                      />
                      <Text style={[styles.dirText, { color: colors.textMuted }]}>
                        {item.callType === 'video' ? 'Video' : 'Audio'}
                      </Text>
                    </View>

                    {dur ? (
                      <Text style={[styles.duration, { color: colors.textMuted }]}>{dur}</Text>
                    ) : null}

                    {item.hasTranscript && (
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          router.push(`/transcript/${item.callId}` as never);
                        }}
                        hitSlop={12}
                        accessibilityRole="button"
                        accessibilityLabel="View transcript"
                        accessibilityHint="Opens the saved transcript for this call"
                      >
                        <Feather name="file-text" size={13} color={colors.primary} />
                      </Pressable>
                    )}
                  </View>
                </View>

                <Feather name="chevron-right" size={16} color={colors.border} />
              </Pressable>
            );
          }}
        />
      )}

      {/* ── Detail sheet ──────────────────────────────────────────────────────── */}
      {detail && (
        <Pressable style={styles.scrim} onPress={() => { if (!calling) setDetail(null); }}>
          <Pressable
            style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => {}}
            accessibilityViewIsModal
          >
            <View style={[styles.handle, { backgroundColor: colors.border }]} />

            {/* Title */}
            <View style={styles.sheetTitleRow}>
              <Feather
                name={detail.callType === 'video' ? 'video' : 'phone'}
                size={20}
                color={colors.primary}
              />
              <Text style={[styles.sheetTitle, { color: colors.text }]}>
                {detail.callType === 'video' ? 'Video Call' : 'Audio Call'}
              </Text>
            </View>

            {/* Participants */}
            <View style={[styles.detailSection, { borderColor: colors.border }]}>
              {detail.participants.map((p) => {
                const isMe = p.userId === myUserId;
                return (
                  <View key={p.userId} style={styles.participantRow}>
                    <View style={[styles.avatarDot, { backgroundColor: colors.primary + '33' }]}>
                      <Text style={[styles.avatarInitial, { color: colors.primary }]}>
                        {(p.fullName ?? p.phone ?? '?').charAt(0).toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.participantName, { color: colors.text }]}>
                        {p.fullName ?? p.phone ?? 'Unknown'}{isMe ? ' (You)' : ''}
                      </Text>
                      {!p.fullName && (
                        <Text style={[styles.participantSub, { color: colors.textMuted }]}>{p.phone}</Text>
                      )}
                    </View>
                    <Text style={[styles.participantStatus, { color: colors.textMuted }]}>
                      {p.participantStatus}
                    </Text>
                  </View>
                );
              })}
            </View>

            {/* Meta rows */}
            {(() => {
              const st  = STATUS_CONFIG[detail.effectiveStatus] ?? DEFAULT_STATUS;
              const dur = formatDuration(detail.durationSeconds);
              const items: Array<{ icon: string; label: string; value: string; valueColor?: string }> = [
                { icon: detail.direction === 'incoming' ? 'phone-incoming' : 'phone-outgoing',
                  label: 'Direction',
                  value: detail.direction === 'incoming' ? 'Incoming' : 'Outgoing' },
                { icon: 'activity',    label: 'Status',   value: st.label, valueColor: st.color },
                { icon: 'calendar',    label: 'Date',     value: formatFullDateTime(detail.createdAt) },
                ...(dur ? [{ icon: 'clock', label: 'Duration', value: dur }] : []),
              ];
              return items.map((row) => (
                <View key={row.label} style={[styles.metaRow, { borderColor: colors.border }]}>
                  <Feather name={row.icon as never} size={14} color={colors.textMuted} style={{ width: 20 }} />
                  <Text style={[styles.metaLabel, { color: colors.textMuted }]}>{row.label}</Text>
                  <Text style={[styles.metaValue, { color: row.valueColor ?? colors.text }]}>{row.value}</Text>
                </View>
              ));
            })()}

            {/* Transcript shortcut */}
            {detail.hasTranscript && (
              <Pressable
                style={[styles.transcriptBtn, { borderColor: colors.primary + '55', backgroundColor: colors.primary + '11' }]}
                onPress={() => {
                  setDetail(null);
                  router.push(`/transcript/${detail.callId}` as never);
                }}
                accessibilityRole="button"
                accessibilityLabel="View saved transcript"
              >
                <Feather name="file-text" size={15} color={colors.primary} />
                <Text style={[styles.transcriptBtnText, { color: colors.primary }]}>View Saved Transcript</Text>
              </Pressable>
            )}

            {/* Callback — 1-to-1 only */}
            {getOtherUserId(detail, myUserId) && (
              <View style={styles.callbackRow}>
                <Pressable
                  style={[styles.callbackBtn, { backgroundColor: colors.primary, opacity: calling ? 0.6 : 1 }]}
                  disabled={calling}
                  onPress={() => handleCallback('audio')}
                  accessibilityRole="button"
                  accessibilityLabel="Audio call back"
                  accessibilityState={{ disabled: calling }}
                >
                  {calling
                    ? <ActivityIndicator size="small" color="#FFF" />
                    : <Feather name="phone" size={15} color="#FFF" />
                  }
                  <Text style={styles.callbackBtnText}>Audio Call Back</Text>
                </Pressable>
                <Pressable
                  style={[styles.callbackBtn, { backgroundColor: '#1D4ED8', opacity: calling ? 0.6 : 1 }]}
                  disabled={calling}
                  onPress={() => handleCallback('video')}
                  accessibilityRole="button"
                  accessibilityLabel="Video call back"
                  accessibilityState={{ disabled: calling }}
                >
                  {calling
                    ? <ActivityIndicator size="small" color="#FFF" />
                    : <Feather name="video" size={15} color="#FFF" />
                  }
                  <Text style={styles.callbackBtnText}>Video Call Back</Text>
                </Pressable>
              </View>
            )}
          </Pressable>
        </Pressable>
      )}
    </View>
  );
}

// ─── StatCell ─────────────────────────────────────────────────────────────────

function StatCell({ label, value, color }: { label: string; value: number | string; color: string }) {
  const colors = useColors();
  return (
    <View style={styles.statCell}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: colors.textMuted }]}>{label}</Text>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container:   { flex: 1 },
  header:      { paddingHorizontal: 16, paddingBottom: 14 },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },

  statsRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 14,
    marginBottom: 14,
  },
  statCell:    { flex: 1, alignItems: 'center', gap: 3 },
  statValue:   { fontSize: 18, fontWeight: '800' },
  statLabel:   { fontSize: 10, fontWeight: '500' },
  statDivider: { width: 1, marginVertical: 4 },

  subFilterRow: { paddingHorizontal: 16, gap: 6, marginBottom: 10, flexDirection: 'row' },
  subFilterChip: {
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 5,
    paddingHorizontal: 12,
  },
  subFilterText: { fontSize: 11, fontWeight: '600' },

  centred:   { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 60 },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  errorText:  { flex: 1, fontSize: 13, color: '#E63946' },
  errorRetry: { fontSize: 13, fontWeight: '700' },

  list:      { paddingHorizontal: 16 },
  separator: { height: 1 },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  iconBubble: {
    width: 42, height: 42, borderRadius: 21,
    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  logInfo:   { flex: 1, gap: 4 },
  logTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  logName:   { fontSize: 14, fontWeight: '700', flex: 1, marginRight: 8 },
  logDate:   { fontSize: 11 },
  logMidRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  statusPill: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 7, paddingVertical: 2 },
  statusText: { fontSize: 10, fontWeight: '700' },
  dirBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 2,
    borderRadius: 8, paddingHorizontal: 5, paddingVertical: 2,
  },
  typeBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 2,
    borderRadius: 8, paddingHorizontal: 5, paddingVertical: 2,
  },
  dirText:  { fontSize: 9, fontWeight: '600' },
  duration: { fontSize: 11 },
  empty:    { alignItems: 'center', paddingTop: 60, gap: 12 },
  emptyText: { fontSize: 14, fontWeight: '500' },

  // Detail sheet
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1,
    padding: 24, gap: 12,
  },
  handle:        { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 4 },
  sheetTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sheetTitle:    { fontSize: 18, fontWeight: '800' },

  detailSection:  { borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 8, gap: 10 },
  participantRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatarDot: {
    width: 34, height: 34, borderRadius: 17,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarInitial:     { fontSize: 14, fontWeight: '800' },
  participantName:   { fontSize: 14, fontWeight: '600' },
  participantSub:    { fontSize: 11 },
  participantStatus: { fontSize: 11, textTransform: 'capitalize' },

  metaRow:   { flexDirection: 'row', alignItems: 'center', gap: 10 },
  metaLabel: { fontSize: 13, flex: 1 },
  metaValue: { fontSize: 13, fontWeight: '600' },

  transcriptBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderRadius: 12,
    paddingVertical: 12, paddingHorizontal: 14,
  },
  transcriptBtnText: { fontSize: 14, fontWeight: '600' },

  callbackRow: { flexDirection: 'row', gap: 10 },
  callbackBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 6,
    paddingVertical: 13, borderRadius: 12,
  },
  callbackBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
