/**
 * components/call/ParticipantListSheet.tsx
 *
 * Bottom sheet that shows all DB call participants with their current status.
 *
 * Host capabilities:
 *   - Remove any active participant (user-minus button)
 *   - Open the contact picker to add a new participant
 *
 * Non-host: read-only view.
 *
 * Props derive from the periodic DB poll in room.tsx so the list stays
 * fresh without requiring a separate fetch here.
 */

import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import type { CallParticipant } from '@/services/callApi';

// ─── Status display helpers ───────────────────────────────────────────────────

const STATUS_LABELS: Record<string, string> = {
  invited:  'Invited',
  ringing:  'Ringing',
  accepted: 'Accepted',
  joined:   'In call',
  left:     'Left',
  declined: 'Declined',
  removed:  'Removed',
};

const STATUS_COLORS: Record<string, string> = {
  invited:  '#F59E0B',
  ringing:  '#F59E0B',
  accepted: '#3B82F6',
  joined:   '#008A44',
  left:     '#64748B',
  declined: '#E63946',
  removed:  '#E63946',
};

/** Statuses where a participant is still considered active in the call. */
const ACTIVE_STATUSES = new Set(['invited', 'ringing', 'accepted', 'joined']);

// ─── Component ────────────────────────────────────────────────────────────────

interface Props {
  visible:          boolean;
  onClose:          () => void;
  participants:     CallParticipant[];
  isHost:           boolean;
  hostUserId:       string;
  myUserId:         string;
  onRemove:         (userId: string) => Promise<void>;
  onAddParticipant: () => void;
  removing:         string | null;   // userId currently being removed (shows spinner)
}

export function ParticipantListSheet({
  visible,
  onClose,
  participants,
  isHost,
  hostUserId,
  myUserId,
  onRemove,
  onAddParticipant,
  removing,
}: Props) {
  const insets      = useSafeAreaInsets();
  const activeCount = participants.filter((p) => ACTIVE_STATUSES.has(p.participantStatus)).length;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      {/* Tap outside to close */}
      <Pressable style={styles.overlay} onPress={onClose}>
        {/* Sheet — stop propagation so taps inside don't close */}
        <Pressable onPress={() => {}} style={[styles.sheet, { paddingBottom: insets.bottom + 20 }]}>

          {/* Handle */}
          <View style={styles.handle} />

          {/* Title row */}
          <View style={styles.titleRow}>
            <Text style={styles.title}>Participants ({activeCount})</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityLabel="Close participants list"
              accessibilityRole="button"
            >
              <Feather name="x" size={20} color="#94A3B8" />
            </Pressable>
          </View>

          {/* Participant list */}
          <FlatList
            data={participants}
            keyExtractor={(item) => item.userId}
            style={styles.list}
            renderItem={({ item }) => {
              const isMe       = item.userId === myUserId;
              const isItemHost = item.userId === hostUserId;
              const canRemove  = isHost && !isMe && ACTIVE_STATUSES.has(item.participantStatus);
              const isRemoving = removing === item.userId;

              const displayName = item.fullName ?? item.phone;
              const initials    = displayName
                .split(' ')
                .map((w) => w[0] ?? '')
                .join('')
                .toUpperCase()
                .slice(0, 2) || '?';

              const statusColor = STATUS_COLORS[item.participantStatus] ?? '#64748B';

              return (
                <View style={styles.row}>
                  {/* Avatar */}
                  <View style={[styles.avatar, { backgroundColor: statusColor + '22' }]}>
                    <Text style={[styles.avatarText, { color: statusColor }]}>{initials}</Text>
                  </View>

                  {/* Info */}
                  <View style={styles.rowInfo}>
                    <View style={styles.nameRow}>
                      <Text style={styles.name} numberOfLines={1}>{displayName}</Text>
                      {isItemHost && (
                        <View style={styles.hostBadge}>
                          <Text style={styles.hostBadgeText}>Host</Text>
                        </View>
                      )}
                      {isMe && !isItemHost && (
                        <View style={styles.meBadge}>
                          <Text style={styles.meBadgeText}>You</Text>
                        </View>
                      )}
                    </View>
                    <Text style={[styles.statusText, { color: statusColor }]}>
                      {STATUS_LABELS[item.participantStatus] ?? item.participantStatus}
                    </Text>
                  </View>

                  {/* Remove button (host only, active, not self) */}
                  {canRemove && (
                    <Pressable
                      onPress={() => onRemove(item.userId)}
                      disabled={!!removing}
                      hitSlop={8}
                      style={[styles.removeBtn, !!removing && styles.removeBtnDisabled]}
                      accessibilityLabel={`Remove ${displayName}`}
                      accessibilityRole="button"
                    >
                      {isRemoving
                        ? <ActivityIndicator size="small" color="#E63946" />
                        : <Feather name="user-minus" size={16} color="#E63946" />
                      }
                    </Pressable>
                  )}
                </View>
              );
            }}
            ListEmptyComponent={() => (
              <View style={styles.emptyState}>
                <Feather name="users" size={28} color="#334155" />
                <Text style={styles.emptyText}>No participant data yet</Text>
              </View>
            )}
          />

          {/* Add Participant — host only */}
          {isHost && (
            <Pressable
              onPress={onAddParticipant}
              style={styles.addBtn}
              accessibilityLabel="Add participant"
              accessibilityRole="button"
            >
              <Feather name="user-plus" size={16} color="#FFFFFF" />
              <Text style={styles.addBtnText}>Add Participant</Text>
            </Pressable>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent:  'flex-end',
  },
  sheet: {
    backgroundColor:     '#0F172A',
    borderTopLeftRadius:  24,
    borderTopRightRadius: 24,
    paddingHorizontal:    20,
    paddingTop:           12,
    maxHeight:            '80%',
  },
  handle: {
    width:        36,
    height:       4,
    borderRadius: 2,
    backgroundColor: '#334155',
    alignSelf:    'center',
    marginBottom: 18,
  },
  titleRow: {
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'space-between',
    marginBottom:   16,
  },
  title: {
    color:      '#F1F5F9',
    fontSize:   17,
    fontWeight: '700',
  },
  list: { maxHeight: 360 },
  row: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
  },
  avatar: {
    width:        40,
    height:       40,
    borderRadius: 20,
    alignItems:     'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: {
    fontSize:   15,
    fontWeight: '700',
  },
  rowInfo: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  name:    { color: '#F1F5F9', fontSize: 14, fontWeight: '600' },
  hostBadge: {
    backgroundColor: '#F97316',
    borderRadius:    5,
    paddingHorizontal: 5,
    paddingVertical:   1,
  },
  hostBadgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800' },
  meBadge: {
    backgroundColor: '#1E3A5A',
    borderRadius:    5,
    paddingHorizontal: 5,
    paddingVertical:   1,
  },
  meBadgeText: { color: '#94A3B8', fontSize: 9, fontWeight: '700' },
  statusText: { fontSize: 11, fontWeight: '500' },
  removeBtn: {
    padding: 6,
    flexShrink: 0,
  },
  removeBtnDisabled: { opacity: 0.4 },
  emptyState: {
    alignItems:    'center',
    paddingVertical: 32,
    gap: 8,
  },
  emptyText: { color: '#475569', fontSize: 13 },
  addBtn: {
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'center',
    gap:            8,
    backgroundColor: '#008A44',
    borderRadius:   14,
    paddingVertical: 15,
    marginTop:      16,
  },
  addBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
});
