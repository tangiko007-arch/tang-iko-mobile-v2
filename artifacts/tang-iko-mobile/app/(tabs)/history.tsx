import React, { useState } from 'react';
import {
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { StarRating } from '@/components/StarRating';
import { CALL_CATEGORIES, CallLog } from '@/types/callTypes';
import { MOCK_CALL_HISTORY } from '@/data/mockCallHistory';
import * as Haptics from 'expo-haptics';

const STATUS_COLORS = {
  completed: '#008A44',
  missed: '#F59E0B',
  declined: '#E63946',
};

const STATUS_LABELS = {
  completed: 'Completed',
  missed: 'Missed',
  declined: 'Declined',
};

function formatDuration(secs: number): string {
  if (secs === 0) return '—';
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diff = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

interface RatingSheetState {
  logId: string;
  current: number;
  feedback: string;
}

export default function HistoryScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [logs, setLogs] = useState<CallLog[]>(MOCK_CALL_HISTORY);
  const [ratingSheet, setRatingSheet] = useState<RatingSheetState | null>(null);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const saveRating = () => {
    if (!ratingSheet) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setLogs((prev) =>
      prev.map((l) =>
        l.id === ratingSheet.logId
          ? { ...l, rating: ratingSheet.current, feedback: ratingSheet.feedback.trim() || undefined }
          : l
      )
    );
    setRatingSheet(null);
  };

  const openRating = (log: CallLog) => {
    if (log.status !== 'completed') return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRatingSheet({
      logId: log.id,
      current: log.rating ?? 0,
      feedback: log.feedback ?? '',
    });
  };

  const stats = {
    total: logs.filter((l) => l.status === 'completed').length,
    missed: logs.filter((l) => l.status === 'missed').length,
    avgRating:
      logs.filter((l) => l.rating).reduce((sum, l) => sum + (l.rating ?? 0), 0) /
      (logs.filter((l) => l.rating).length || 1),
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Call History</Text>
      </View>

      {/* Stats row */}
      <View
        style={[
          styles.statsRow,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <StatCell label="Completed" value={stats.total} color={STATUS_COLORS.completed} />
        <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
        <StatCell label="Missed" value={stats.missed} color={STATUS_COLORS.missed} />
        <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
        <StatCell
          label="Avg Rating"
          value={isNaN(stats.avgRating) ? '—' : stats.avgRating.toFixed(1) + '★'}
          color="#F59E0B"
        />
      </View>

      <FlatList
        data={logs}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        scrollEnabled={!!logs.length}
        contentContainerStyle={[
          styles.list,
          { paddingBottom: bottomPad + (Platform.OS === 'web' ? 34 : 90) },
        ]}
        ItemSeparatorComponent={() => (
          <View style={[styles.separator, { backgroundColor: colors.border }]} />
        )}
        renderItem={({ item }) => {
          const cat = CALL_CATEGORIES.find((c) => c.id === item.category);
          const statusColor = STATUS_COLORS[item.status];

          return (
            <Pressable
              onPress={() => openRating(item)}
              style={({ pressed }) => [
                styles.logRow,
                { backgroundColor: colors.surface, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              {/* Category icon */}
              <View
                style={[
                  styles.catDot,
                  { backgroundColor: (cat?.color ?? '#888') + '33' },
                ]}
              >
                <Text style={styles.catEmoji}>{cat?.icon ?? '📞'}</Text>
              </View>

              {/* Info */}
              <View style={styles.logInfo}>
                <View style={styles.logTopRow}>
                  <Text style={[styles.logCounterpart, { color: colors.text }]} numberOfLines={1}>
                    {item.counterpartName}
                  </Text>
                  <Text style={[styles.logDate, { color: colors.textMuted }]}>
                    {formatDate(item.date)}
                  </Text>
                </View>

                <View style={styles.logMidRow}>
                  <View
                    style={[
                      styles.statusPill,
                      { backgroundColor: statusColor + '22', borderColor: statusColor + '55' },
                    ]}
                  >
                    <Text style={[styles.statusText, { color: statusColor }]}>
                      {STATUS_LABELS[item.status]}
                    </Text>
                  </View>
                  <View
                    style={[styles.catTag, { backgroundColor: (cat?.color ?? '#888') + '22' }]}
                  >
                    <Text style={[styles.catTagText, { color: cat?.color ?? '#888' }]}>
                      {cat?.label ?? item.category}
                    </Text>
                  </View>
                  <Text style={[styles.duration, { color: colors.textMuted }]}>
                    {formatDuration(item.durationSeconds)}
                  </Text>
                </View>

                {/* Rating */}
                {item.status === 'completed' && (
                  <View style={styles.ratingRow}>
                    <StarRating value={item.rating ?? 0} size={14} readonly />
                    {!item.rating && (
                      <Text style={[styles.ratePrompt, { color: colors.primary }]}>
                        Tap to rate
                      </Text>
                    )}
                    {item.feedback ? (
                      <Text style={[styles.feedbackSnip, { color: colors.textMuted }]} numberOfLines={1}>
                        "{item.feedback}"
                      </Text>
                    ) : null}
                  </View>
                )}
              </View>

              <Feather name="chevron-right" size={16} color={colors.border} />
            </Pressable>
          );
        }}
        ListEmptyComponent={() => (
          <View style={styles.empty}>
            <Feather name="phone-missed" size={36} color={colors.textMuted} />
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              No calls yet
            </Text>
          </View>
        )}
      />

      {/* Rating bottom sheet */}
      {ratingSheet && (
        <Pressable
          style={styles.ratingScrim}
          onPress={() => setRatingSheet(null)}
        >
          <Pressable
            style={[
              styles.ratingSheet,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
            onPress={() => {}}
          >
            <View style={[styles.handle, { backgroundColor: colors.border }]} />
            <Text style={[styles.ratingSheetTitle, { color: colors.text }]}>
              Rate this call
            </Text>
            <StarRating
              value={ratingSheet.current}
              size={32}
              onChange={(v) => setRatingSheet((s) => s && { ...s, current: v })}
            />
            <TextInput
              style={[
                styles.feedbackInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              placeholder="Optional feedback…"
              placeholderTextColor={colors.textMuted}
              value={ratingSheet.feedback}
              onChangeText={(t) => setRatingSheet((s) => s && { ...s, feedback: t })}
              multiline
              maxLength={200}
            />
            <Pressable
              onPress={saveRating}
              style={({ pressed }) => [
                styles.saveRatingBtn,
                { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Text style={styles.saveRatingText}>Save Rating</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      )}
    </View>
  );
}

function StatCell({
  label,
  value,
  color,
}: {
  label: string;
  value: number | string;
  color: string;
}) {
  const colors = useColors();
  return (
    <View style={styles.statCell}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: colors.textMuted }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 16, paddingBottom: 14 },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  statsRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 14,
    marginBottom: 14,
  },
  statCell: { flex: 1, alignItems: 'center', gap: 3 },
  statValue: { fontSize: 18, fontWeight: '800' },
  statLabel: { fontSize: 10, fontWeight: '500' },
  statDivider: { width: 1, marginVertical: 4 },
  list: { paddingHorizontal: 16 },
  separator: { height: 1 },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  catDot: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  catEmoji: { fontSize: 18 },
  logInfo: { flex: 1, gap: 4 },
  logTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  logCounterpart: { fontSize: 14, fontWeight: '700', flex: 1 },
  logDate: { fontSize: 11 },
  logMidRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusPill: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  statusText: { fontSize: 10, fontWeight: '700' },
  catTag: { borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  catTagText: { fontSize: 10, fontWeight: '600' },
  duration: { fontSize: 11 },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ratePrompt: { fontSize: 11, fontWeight: '600' },
  feedbackSnip: { fontSize: 11, flex: 1 },
  empty: { alignItems: 'center', paddingTop: 60, gap: 12 },
  emptyText: { fontSize: 14, fontWeight: '500' },
  // Rating sheet
  ratingScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  ratingSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 16,
  },
  handle: { width: 38, height: 4, borderRadius: 2 },
  ratingSheetTitle: { fontSize: 18, fontWeight: '800' },
  feedbackInput: {
    width: '100%',
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    minHeight: 70,
    textAlignVertical: 'top',
  },
  saveRatingBtn: {
    width: '100%',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  saveRatingText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
});
