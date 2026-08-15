import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import {
  ApprovalStatus,
  InterpreterCandidate,
  MOCK_INTERPRETERS,
} from '@/data/mockInterpreters';

const TABS: { id: ApprovalStatus; label: string }[] = [
  { id: 'pending_approval', label: 'Pending' },
  { id: 'approved',         label: 'Approved' },
  { id: 'rejected',         label: 'Rejected' },
];

// EXPO_PUBLIC_DOMAIN is a full origin (e.g. "https://mobiles.tangiko.com").
const _origin = (process.env.EXPO_PUBLIC_DOMAIN ?? '').replace(/\/$/, '');
const BASE_URL = _origin ? `${_origin}/api` : 'https://localhost/api';

async function approveInterpreter(id: string): Promise<void> {
  if (__DEV__) {
    await new Promise((r) => setTimeout(r, 800));
    return;
  }
  const res = await fetch(`${BASE_URL}/admin/interpreters/${id}/approve`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to approve');
}

async function rejectInterpreter(id: string): Promise<void> {
  if (__DEV__) {
    await new Promise((r) => setTimeout(r, 600));
    return;
  }
  const res = await fetch(`${BASE_URL}/admin/interpreters/${id}/reject`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to reject');
}

export default function AdminInterpretersScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [candidates, setCandidates] = useState<InterpreterCandidate[]>(MOCK_INTERPRETERS);
  const [activeTab, setActiveTab] = useState<ApprovalStatus>('pending_approval');
  const [loading, setLoading] = useState<string | null>(null);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const filtered = candidates.filter((c) => c.approvalStatus === activeTab);

  const counts: Record<ApprovalStatus, number> = {
    pending_approval: candidates.filter((c) => c.approvalStatus === 'pending_approval').length,
    approved: candidates.filter((c) => c.approvalStatus === 'approved').length,
    rejected: candidates.filter((c) => c.approvalStatus === 'rejected').length,
  };

  const handleApprove = (candidate: InterpreterCandidate) => {
    Alert.alert(
      'Approve interpreter',
      `Grant ${candidate.fullName} access to the call queue?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Approve',
          onPress: async () => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            setLoading(candidate.id);
            try {
              await approveInterpreter(candidate.id);
              setCandidates((prev) =>
                prev.map((c) =>
                  c.id === candidate.id ? { ...c, approvalStatus: 'approved' } : c
                )
              );
            } catch {
              Alert.alert('Error', 'Could not approve. Try again.');
            } finally {
              setLoading(null);
            }
          },
        },
      ]
    );
  };

  const handleReject = (candidate: InterpreterCandidate) => {
    Alert.alert(
      'Reject application',
      `Reject ${candidate.fullName}'s interpreter application?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reject',
          style: 'destructive',
          onPress: async () => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
            setLoading(candidate.id);
            try {
              await rejectInterpreter(candidate.id);
              setCandidates((prev) =>
                prev.map((c) =>
                  c.id === candidate.id ? { ...c, approvalStatus: 'rejected' } : c
                )
              );
            } catch {
              Alert.alert('Error', 'Could not reject. Try again.');
            } finally {
              setLoading(null);
            }
          },
        },
      ]
    );
  };

  function formatDate(iso: string) {
    return new Date(iso).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [
            styles.backBtn,
            { backgroundColor: colors.surface, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Feather name="arrow-left" size={18} color={colors.text} />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={[styles.headerTitle, { color: colors.text }]}>
            Interpreter Panel
          </Text>
          <Text style={[styles.headerSub, { color: colors.textMuted }]}>
            Admin · Approval Management
          </Text>
        </View>
        <View style={[styles.adminBadge, { backgroundColor: colors.accent + '22', borderColor: colors.accent }]}>
          <Text style={[styles.adminBadgeText, { color: colors.accent }]}>ADMIN</Text>
        </View>
      </View>

      {/* Status tabs */}
      <View style={styles.tabRow}>
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          const count = counts[tab.id];
          return (
            <Pressable
              key={tab.id}
              onPress={() => setActiveTab(tab.id)}
              style={[
                styles.tab,
                {
                  backgroundColor: active ? colors.primary : colors.surface,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.tabLabel,
                  { color: active ? '#FFFFFF' : colors.textMuted },
                ]}
              >
                {tab.label}
              </Text>
              {count > 0 && (
                <View
                  style={[
                    styles.tabCount,
                    {
                      backgroundColor: active ? 'rgba(255,255,255,0.25)' : colors.primary + '33',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.tabCountText,
                      { color: active ? '#FFFFFF' : colors.primary },
                    ]}
                  >
                    {count}
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        scrollEnabled={!!filtered.length}
        contentContainerStyle={[
          styles.list,
          { paddingBottom: bottomPad + 24 },
        ]}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        renderItem={({ item }) => {
          const isLoading = loading === item.id;
          return (
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              {/* Avatar + name */}
              <View style={styles.cardHeader}>
                <View style={[styles.avatar, { backgroundColor: colors.primary }]}>
                  <Text style={styles.avatarText}>
                    {item.fullName.charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={styles.cardHeaderText}>
                  <Text style={[styles.candidateName, { color: colors.text }]}>
                    {item.fullName}
                  </Text>
                  <Text style={[styles.candidatePhone, { color: colors.textMuted }]}>
                    {item.phone}
                  </Text>
                </View>
                {item.totalSessions > 0 && (
                  <View style={[styles.sessionBadge, { backgroundColor: colors.primary + '22' }]}>
                    <Text style={[styles.sessionText, { color: colors.primary }]}>
                      {item.totalSessions} sessions
                    </Text>
                  </View>
                )}
              </View>

              {/* Details */}
              <View style={styles.detailsGrid}>
                <DetailRow
                  icon="calendar"
                  label="Applied"
                  value={formatDate(item.appliedAt)}
                  colors={colors}
                />
                {item.emergencyContact ? (
                  <DetailRow
                    icon="phone"
                    label="Emergency"
                    value={item.emergencyContact}
                    colors={colors}
                  />
                ) : null}
              </View>

              {/* Dialect tags */}
              {item.dialectTags.length > 0 && (
                <View style={styles.tagsRow}>
                  {item.dialectTags.map((tag) => (
                    <View
                      key={tag}
                      style={[
                        styles.tag,
                        { backgroundColor: colors.primary + '22', borderColor: colors.primary + '44' },
                      ]}
                    >
                      <Text style={[styles.tagText, { color: colors.primary }]}>
                        {tag}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              {/* Actions — only for pending */}
              {activeTab === 'pending_approval' && (
                <View style={styles.actions}>
                  <Pressable
                    onPress={() => handleReject(item)}
                    disabled={isLoading}
                    style={({ pressed }) => [
                      styles.rejectBtn,
                      { borderColor: '#E63946', opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <Feather name="x" size={15} color="#E63946" />
                    <Text style={[styles.rejectBtnText, { color: '#E63946' }]}>
                      Reject
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => handleApprove(item)}
                    disabled={isLoading}
                    style={({ pressed }) => [
                      styles.approveBtn,
                      {
                        backgroundColor: colors.primary,
                        opacity: pressed ? 0.85 : 1,
                        transform: [{ scale: pressed ? 0.97 : 1 }],
                      },
                    ]}
                  >
                    {isLoading ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <>
                        <Feather name="check" size={15} color="#FFFFFF" />
                        <Text style={styles.approveBtnText}>Approve</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              )}

              {/* Approved / Rejected status badge */}
              {activeTab !== 'pending_approval' && (
                <View
                  style={[
                    styles.statusBanner,
                    {
                      backgroundColor:
                        activeTab === 'approved'
                          ? colors.primary + '22'
                          : '#E63946' + '22',
                      borderColor:
                        activeTab === 'approved' ? colors.primary : '#E63946',
                    },
                  ]}
                >
                  <Feather
                    name={activeTab === 'approved' ? 'check-circle' : 'x-circle'}
                    size={14}
                    color={activeTab === 'approved' ? colors.primary : '#E63946'}
                  />
                  <Text
                    style={[
                      styles.statusBannerText,
                      {
                        color:
                          activeTab === 'approved' ? colors.primary : '#E63946',
                      },
                    ]}
                  >
                    {activeTab === 'approved'
                      ? `Approved · ${item.totalSessions} sessions completed`
                      : 'Application rejected'}
                  </Text>
                </View>
              )}
            </View>
          );
        }}
        ListEmptyComponent={() => (
          <View style={styles.empty}>
            <Feather name="users" size={36} color={colors.textMuted} />
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              No {activeTab === 'pending_approval' ? 'pending' : activeTab} applications
            </Text>
          </View>
        )}
      />
    </View>
  );
}

function DetailRow({
  icon,
  label,
  value,
  colors,
}: {
  icon: React.ComponentProps<typeof Feather>['name'];
  label: string;
  value: string;
  colors: ReturnType<typeof import('@/hooks/useColors').useColors>;
}) {
  return (
    <View style={styles.detailRow}>
      <Feather name={icon} size={13} color={colors.textMuted} />
      <Text style={[styles.detailLabel, { color: colors.textMuted }]}>{label}:</Text>
      <Text style={[styles.detailValue, { color: colors.text }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: { flex: 1 },
  headerTitle: { fontSize: 18, fontWeight: '800' },
  headerSub: { fontSize: 11, marginTop: 1 },
  adminBadge: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  adminBadgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  tabRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    marginBottom: 14,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 8,
  },
  tabLabel: { fontSize: 12, fontWeight: '700' },
  tabCount: { borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 },
  tabCountText: { fontSize: 10, fontWeight: '800' },
  list: { paddingHorizontal: 16 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  cardHeaderText: { flex: 1 },
  candidateName: { fontSize: 16, fontWeight: '800' },
  candidatePhone: { fontSize: 12, fontWeight: '500' },
  sessionBadge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  sessionText: { fontSize: 11, fontWeight: '700' },
  detailsGrid: { gap: 5 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailLabel: { fontSize: 12, fontWeight: '500', width: 64 },
  detailValue: { fontSize: 12, fontWeight: '600', flex: 1 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tagText: { fontSize: 11, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 10 },
  rejectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderWidth: 1.5,
    borderRadius: 10,
    paddingVertical: 11,
  },
  rejectBtnText: { fontSize: 13, fontWeight: '700' },
  approveBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 10,
    paddingVertical: 11,
  },
  approveBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  statusBannerText: { fontSize: 12, fontWeight: '600', flex: 1 },
  empty: { alignItems: 'center', paddingTop: 60, gap: 12 },
  emptyText: { fontSize: 14, fontWeight: '500' },
});
