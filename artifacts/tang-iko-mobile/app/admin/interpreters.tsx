import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
// ─── Types ────────────────────────────────────────────────────────────────────

type AdminPanelMode = 'interpreters' | 'user-roles';
type ApprovalStatus = 'pending_approval' | 'approved' | 'rejected';

const INTERPRETER_TABS: { id: ApprovalStatus; label: string }[] = [
  { id: 'pending_approval', label: 'Pending' },
  { id: 'approved',         label: 'Approved' },
  { id: 'rejected',         label: 'Rejected' },
];

import { authedFetch, BASE_URL } from '@/services/apiClient';

// ─── Interpreter candidate type (matches GET /api/admin/interpreter-candidates) ─

interface InterpreterCandidate {
  id:             string;
  phone:          string;
  fullName:       string | null;
  lga:            string | null;
  approvalStatus: ApprovalStatus;
  appliedAt:      string;
}

async function fetchInterpreterCandidates(_token: string): Promise<InterpreterCandidate[]> {
  const res = await authedFetch(`${BASE_URL}/admin/interpreter-candidates`);
  if (!res.ok) throw new Error('Failed to fetch interpreter candidates');
  const data = await res.json();
  return (data.candidates ?? []) as InterpreterCandidate[];
}

// ─── User type ────────────────────────────────────────────────────────────────

interface AdminUser {
  id:             string;
  phone:          string;
  fullName:       string | null;
  role:           string;
  approvalStatus: string | null;
  isAdmin:        boolean;
  registeredAt:   string;
}

const ROLE_LABELS: Record<string, string> = {
  deaf_user:     'Patient / Deaf User',
  doctor_nurse:  'Doctor / Nurse',
  interpreter:   'Interpreter',
  family_member: 'Family Member',
  hearing_user:  'Hearing User',
};

// ─── API helpers ──────────────────────────────────────────────────────────────

async function approveInterpreter(id: string, _token: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/admin/interpreters/${id}/approve`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to approve');
}

async function rejectInterpreter(id: string, _token: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/admin/interpreters/${id}/reject`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to reject');
}

async function fetchAdminUsers(_token: string): Promise<AdminUser[]> {
  const res = await authedFetch(`${BASE_URL}/admin/users`);
  if (!res.ok) throw new Error('Failed to fetch users');
  const data = await res.json();
  return data.users as AdminUser[];
}

/**
 * Toggle admin privilege for a user.
 * Returns the server-authoritative isAdmin value from the response body.
 * The __DEV__ stub was removed in FIX-020 — real API call always fires.
 */
async function toggleRole(
  targetUserId: string,
  makeAdmin: boolean,
  token: string
): Promise<{ isAdmin: boolean }> {
  const res = await fetch(`${BASE_URL}/admin/toggle-role`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ targetUserId, makeAdmin }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as any).error ?? 'Failed to toggle role');
  }
  const data = await res.json() as { success: boolean; user: { id: string; isAdmin: boolean } };
  // Use the server-returned value — never manufacture admin state locally (FIX-020 Part 17)
  return { isAdmin: data.user.isAdmin };
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function AdminInterpretersScreen() {
  const colors  = useColors();
  const insets  = useSafeAreaInsets();
  const router  = useRouter();
  const { session } = useAuth();

  // Panel mode — interpreter approvals vs user roles
  const [panelMode, setPanelMode] = useState<AdminPanelMode>('interpreters');

  // Interpreter approval state
  const [candidates,        setCandidates]        = useState<InterpreterCandidate[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [activeTab,         setActiveTab]         = useState<ApprovalStatus>('pending_approval');
  const [loading,           setLoading]           = useState<string | null>(null);

  // User roles state
  const [users,        setUsers]        = useState<AdminUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [togglingId,   setTogglingId]   = useState<string | null>(null);

  const topPad    = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;
  const token     = session?.accessToken ?? '';

  // ── Load interpreter candidates ────────────────────────────────────────────

  const loadCandidates = useCallback(() => {
    if (!token) return;
    setCandidatesLoading(true);
    fetchInterpreterCandidates(token)
      .then(setCandidates)
      .catch(() => Alert.alert('Error', 'Could not load interpreter candidates.'))
      .finally(() => setCandidatesLoading(false));
  }, [token]);

  // Re-fetch whenever the screen gains focus (picks up new pending registrations)
  useFocusEffect(
    useCallback(() => {
      if (panelMode === 'interpreters') loadCandidates();
    }, [panelMode, loadCandidates])
  );

  // Re-fetch when the admin switches to the interpreters panel
  useEffect(() => {
    if (panelMode === 'interpreters') loadCandidates();
  }, [panelMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Load users when switching to user-roles panel ──────────────────────────
  useEffect(() => {
    if (panelMode !== 'user-roles') return;
    setUsersLoading(true);
    fetchAdminUsers(token)
      .then(setUsers)
      .catch(() => Alert.alert('Error', 'Could not load users.'))
      .finally(() => setUsersLoading(false));
  }, [panelMode, token]);

  // ── Interpreter approval helpers ───────────────────────────────────────────
  const filtered = candidates.filter((c) => c.approvalStatus === activeTab);
  const counts: Record<ApprovalStatus, number> = {
    pending_approval: candidates.filter((c) => c.approvalStatus === 'pending_approval').length,
    approved:         candidates.filter((c) => c.approvalStatus === 'approved').length,
    rejected:         candidates.filter((c) => c.approvalStatus === 'rejected').length,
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
              await approveInterpreter(candidate.id, token);
              setCandidates((prev) =>
                prev.map((c) => c.id === candidate.id ? { ...c, approvalStatus: 'approved' } : c)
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
              await rejectInterpreter(candidate.id, token);
              setCandidates((prev) =>
                prev.map((c) => c.id === candidate.id ? { ...c, approvalStatus: 'rejected' } : c)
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

  // ── Toggle admin role ──────────────────────────────────────────────────────
  const handleToggleAdmin = async (user: AdminUser) => {
    const makeAdmin = !user.isAdmin;
    const action    = makeAdmin ? 'Promote to admin' : 'Demote from admin';
    const label     = user.fullName ?? user.phone;

    Alert.alert(
      action,
      `${makeAdmin ? 'Grant admin privileges to' : 'Remove admin privileges from'} ${label}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: action,
          style: makeAdmin ? 'default' : 'destructive',
          onPress: async () => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            setTogglingId(user.id);
            try {
              // Use server-returned isAdmin — never manufacture admin state locally (FIX-020)
              const { isAdmin: confirmedAdmin } = await toggleRole(user.id, makeAdmin, token);
              setUsers((prev) =>
                prev.map((u) => u.id === user.id ? { ...u, isAdmin: confirmedAdmin } : u)
              );
            } catch (err: any) {
              Alert.alert('Error', err?.message ?? 'Could not update admin status.');
            } finally {
              setTogglingId(null);
            }
          },
        },
      ]
    );
  };

  function formatDate(iso: string) {
    return new Date(iso).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric',
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────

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
          <Text style={[styles.headerTitle, { color: colors.text }]}>Admin Panel</Text>
          <Text style={[styles.headerSub, { color: colors.textMuted }]}>
            {panelMode === 'interpreters' ? 'Interpreter Approvals' : 'User Roles & Admins'}
          </Text>
        </View>
        <View style={[styles.adminBadge, { backgroundColor: colors.accent + '22', borderColor: colors.accent }]}>
          <Text style={[styles.adminBadgeText, { color: colors.accent }]}>ADMIN</Text>
        </View>
      </View>

      {/* Panel mode switcher */}
      <View style={[styles.modeSwitcher, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {(
          [
            { id: 'interpreters', label: 'Interpreter Approvals', icon: 'user-check' },
            { id: 'user-roles',   label: 'User Roles',            icon: 'shield'     },
          ] as const
        ).map((m) => {
          const active = panelMode === m.id;
          return (
            <Pressable
              key={m.id}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setPanelMode(m.id);
              }}
              style={[
                styles.modeBtn,
                {
                  backgroundColor: active ? colors.primary : 'transparent',
                  borderColor:     active ? colors.primary : 'transparent',
                },
              ]}
            >
              <Feather name={m.icon} size={13} color={active ? '#FFFFFF' : colors.textMuted} />
              <Text style={[styles.modeBtnText, { color: active ? '#FFFFFF' : colors.textMuted }]}>
                {m.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* ═══ INTERPRETER APPROVAL PANEL ═══ */}
      {panelMode === 'interpreters' && (
        <>
          {/* Status tabs */}
          <View style={styles.tabRow}>
            {INTERPRETER_TABS.map((tab) => {
              const active = activeTab === tab.id;
              const count  = counts[tab.id];
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => setActiveTab(tab.id)}
                  style={[
                    styles.tab,
                    {
                      backgroundColor: active ? colors.primary : colors.surface,
                      borderColor:     active ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.tabLabel, { color: active ? '#FFFFFF' : colors.textMuted }]}>
                    {tab.label}
                  </Text>
                  {count > 0 && (
                    <View
                      style={[
                        styles.tabCount,
                        { backgroundColor: active ? 'rgba(255,255,255,0.25)' : colors.primary + '33' },
                      ]}
                    >
                      <Text style={[styles.tabCountText, { color: active ? '#FFFFFF' : colors.primary }]}>
                        {count}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>

          {candidatesLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} size="large" />
            </View>
          ) : (
            <FlatList
              data={filtered}
              keyExtractor={(item) => item.id}
              showsVerticalScrollIndicator={false}
              scrollEnabled={!!filtered.length}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad + 24 }]}
              ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
              renderItem={({ item }) => {
                const isLoading    = loading === item.id;
                const displayName  = item.fullName ?? item.phone;
                const initials     = displayName.charAt(0).toUpperCase();
                return (
                  <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    {/* Avatar + name */}
                    <View style={styles.cardHeader}>
                      <View style={[styles.avatar, { backgroundColor: colors.primary }]}>
                        <Text style={styles.avatarText}>{initials}</Text>
                      </View>
                      <View style={styles.cardHeaderText}>
                        <Text style={[styles.candidateName, { color: colors.text }]}>{displayName}</Text>
                        <Text style={[styles.candidatePhone, { color: colors.textMuted }]}>{item.phone}</Text>
                      </View>
                    </View>

                    {/* Details */}
                    <View style={styles.detailsGrid}>
                      <DetailRow icon="calendar" label="Applied" value={formatDate(item.appliedAt)} colors={colors} />
                      {item.lga ? (
                        <DetailRow icon="map-pin" label="LGA" value={item.lga} colors={colors} />
                      ) : null}
                    </View>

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
                          <Text style={[styles.rejectBtnText, { color: '#E63946' }]}>Reject</Text>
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

                    {/* Status banner */}
                    {activeTab !== 'pending_approval' && (
                      <View
                        style={[
                          styles.statusBanner,
                          {
                            backgroundColor: activeTab === 'approved' ? colors.primary + '22' : '#E63946' + '22',
                            borderColor:     activeTab === 'approved' ? colors.primary : '#E63946',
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
                            { color: activeTab === 'approved' ? colors.primary : '#E63946' },
                          ]}
                        >
                          {activeTab === 'approved' ? 'Approved' : 'Application rejected'}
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
          )}
        </>
      )}

      {/* ═══ USER ROLES PANEL ═══ */}
      {panelMode === 'user-roles' && (
        <>
          {usersLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} size="large" />
            </View>
          ) : (
            <FlatList
              data={users}
              keyExtractor={(item) => item.id}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad + 24 }]}
              ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
              renderItem={({ item }) => {
                const isToggling = togglingId === item.id;
                const initials   = (item.fullName ?? item.phone)
                  .split(' ')
                  .map((w) => w[0] ?? '')
                  .join('')
                  .toUpperCase()
                  .slice(0, 2);

                return (
                  <View
                    style={[
                      styles.userCard,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                      item.isAdmin && { borderColor: '#F97316' },
                    ]}
                  >
                    {/* Avatar */}
                    <View
                      style={[
                        styles.userAvatar,
                        { backgroundColor: item.isAdmin ? '#F97316' : colors.primary },
                      ]}
                    >
                      <Text style={styles.userAvatarText}>{initials}</Text>
                    </View>

                    {/* Info */}
                    <View style={styles.userInfo}>
                      <View style={styles.userNameRow}>
                        <Text style={[styles.userName, { color: colors.text }]} numberOfLines={1}>
                          {item.fullName ?? item.phone}
                        </Text>
                        {item.isAdmin && (
                          <View style={[styles.adminPill, { backgroundColor: '#F97316' }]}>
                            <Text style={styles.adminPillText}>ADMIN</Text>
                          </View>
                        )}
                      </View>
                      <Text style={[styles.userPhone, { color: colors.textMuted }]}>{item.phone}</Text>
                      <Text style={[styles.userRole, { color: colors.primary }]}>
                        {ROLE_LABELS[item.role] ?? item.role}
                      </Text>
                    </View>

                    {/* Toggle */}
                    <View style={styles.toggleWrap}>
                      {isToggling ? (
                        <ActivityIndicator color={colors.primary} size="small" />
                      ) : (
                        <Switch
                          value={item.isAdmin}
                          onValueChange={() => handleToggleAdmin(item)}
                          trackColor={{ false: colors.border, true: '#F9731640' }}
                          thumbColor={item.isAdmin ? '#F97316' : colors.textMuted}
                        />
                      )}
                      <Text style={[styles.toggleLabel, { color: colors.textMuted }]}>
                        Admin
                      </Text>
                    </View>
                  </View>
                );
              }}
              ListEmptyComponent={() => (
                <View style={styles.empty}>
                  <Feather name="users" size={36} color={colors.textMuted} />
                  <Text style={[styles.emptyText, { color: colors.textMuted }]}>No users found</Text>
                </View>
              )}
            />
          )}
        </>
      )}
    </View>
  );
}

// ─── DetailRow ────────────────────────────────────────────────────────────────

function DetailRow({
  icon, label, value, colors,
}: {
  icon:   React.ComponentProps<typeof Feather>['name'];
  label:  string;
  value:  string;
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

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           12,
    paddingHorizontal: 16,
    paddingBottom:     14,
  },
  backBtn: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
  },
  headerText:      { flex: 1 },
  headerTitle:     { fontSize: 18, fontWeight: '800' },
  headerSub:       { fontSize: 11, marginTop: 1 },
  adminBadge:      { borderRadius: 10, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3 },
  adminBadgeText:  { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },

  // Mode switcher
  modeSwitcher: {
    flexDirection:  'row',
    marginHorizontal: 16,
    marginBottom:   14,
    borderRadius:   12,
    borderWidth:    1,
    padding:        3,
    gap:            3,
  },
  modeBtn: {
    flex:           1,
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'center',
    gap:            5,
    borderRadius:   9,
    paddingVertical: 8,
  },
  modeBtnText: { fontSize: 11, fontWeight: '700' },

  // Interpreter tabs
  tabRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 14 },
  tab: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 5,
    borderRadius: 20, borderWidth: 1, paddingVertical: 8,
  },
  tabLabel:     { fontSize: 12, fontWeight: '700' },
  tabCount:     { borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 },
  tabCountText: { fontSize: 10, fontWeight: '800' },

  list: { paddingHorizontal: 16 },

  // Interpreter card
  card:         { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  cardHeader:   { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar:       { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  avatarText:   { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  cardHeaderText:  { flex: 1 },
  candidateName:   { fontSize: 16, fontWeight: '800' },
  candidatePhone:  { fontSize: 12, fontWeight: '500' },
  sessionBadge:    { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  sessionText:     { fontSize: 11, fontWeight: '700' },
  detailsGrid:     { gap: 5 },
  detailRow:       { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailLabel:     { fontSize: 12, fontWeight: '500', width: 64 },
  detailValue:     { fontSize: 12, fontWeight: '600', flex: 1 },
  tagsRow:         { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag:             { borderRadius: 20, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
  tagText:         { fontSize: 11, fontWeight: '700' },
  actions:         { flexDirection: 'row', gap: 10 },
  rejectBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 5,
    borderWidth: 1.5, borderRadius: 10, paddingVertical: 11,
  },
  rejectBtnText:   { fontSize: 13, fontWeight: '700' },
  approveBtn: {
    flex: 2, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 5,
    borderRadius: 10, paddingVertical: 11,
  },
  approveBtnText:  { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  statusBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderRadius: 10, borderWidth: 1, padding: 10,
  },
  statusBannerText: { fontSize: 12, fontWeight: '600', flex: 1 },

  // User roles card
  userCard: {
    flexDirection:  'row',
    alignItems:     'center',
    gap:            12,
    borderRadius:   14,
    borderWidth:    1,
    paddingVertical:   14,
    paddingHorizontal: 14,
  },
  userAvatar: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  userAvatarText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  userInfo:       { flex: 1, gap: 2 },
  userNameRow:    { flexDirection: 'row', alignItems: 'center', gap: 7 },
  userName:       { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  adminPill:      { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  adminPillText:  { color: '#FFFFFF', fontSize: 8, fontWeight: '800', letterSpacing: 0.5 },
  userPhone:      { fontSize: 11, fontWeight: '500' },
  userRole:       { fontSize: 11, fontWeight: '600' },
  toggleWrap:     { alignItems: 'center', gap: 2 },
  toggleLabel:    { fontSize: 9, fontWeight: '600' },

  // Empty / loading
  center:    { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 60 },
  empty:     { alignItems: 'center', paddingTop: 60, gap: 12 },
  emptyText: { fontSize: 14, fontWeight: '500' },
});
