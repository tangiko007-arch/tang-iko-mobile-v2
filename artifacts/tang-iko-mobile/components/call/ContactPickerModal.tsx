/**
 * components/call/ContactPickerModal.tsx
 *
 * Contact picker for adding a participant to an active group call.
 *
 * Rules (per FIX-010 spec):
 *   - Fetches real contacts from GET /api/contacts
 *   - Only shows contacts with a linked users.id (contact.userId !== null)
 *   - Excludes caller's own account and all users already in the call
 *     (any status except 'removed', which can be re-invited per backend rules)
 *   - Uses contact.userId — never contact.id, phone, or display name — as
 *     the participant identity sent to POST /api/calls/:id/participants
 *   - onSelect() is async; the modal shows a per-row spinner while in flight
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { authedFetch, BASE_URL } from '@/services/apiClient';

// ─── Minimal contact type (mirrors Contact in contacts.tsx) ──────────────────

interface PickerContact {
  id:        string;
  name:      string;
  phone:     string;
  userId:    string | null;   // null = non-Tang-Ikô contact, excluded from picker
  role:      string | null;
  avatarUrl: string | null;
}

// ─── Display helpers ──────────────────────────────────────────────────────────

const AVATAR_COLORS = ['#008A44', '#3B82F6', '#F97316', '#8B5CF6', '#E63946', '#14B8A6', '#F59E0B'];
const ROLE_LABELS: Record<string, string> = {
  deaf_user:     'Patient / Deaf User',
  interpreter:   'Sign Language Interpreter',
  doctor_nurse:  'Doctor / Nurse',
  family_member: 'Family Member',
  hearing_user:  'General / Hearing User',
};

function avatarColor(name: string): string {
  return AVATAR_COLORS[name.charCodeAt(0) % AVATAR_COLORS.length];
}

// ─── Component ────────────────────────────────────────────────────────────────

interface Props {
  visible:        boolean;
  onClose:        () => void;
  /**
   * User IDs to exclude from the picker.
   * Must include: the authenticated user's own ID, and all user IDs already
   * in the call whose participantStatus is not 'removed'.
   */
  excludeUserIds: string[];
  /**
   * Called when the host selects a contact to add.
   * Should call addParticipant(callId, userId) — throws on failure.
   */
  onSelect:       (userId: string, name: string) => Promise<void>;
}

export function ContactPickerModal({
  visible,
  onClose,
  excludeUserIds,
  onSelect,
}: Props) {
  const insets = useSafeAreaInsets();

  const [contacts,  setContacts]  = useState<PickerContact[]>([]);
  const [loading,   setLoading]   = useState(false);
  const [search,    setSearch]    = useState('');
  const [addingId,  setAddingId]  = useState<string | null>(null);

  const excludeSet = new Set(excludeUserIds.filter(Boolean));

  // Fetch contacts when the modal opens
  useEffect(() => {
    if (!visible) {
      setSearch('');
      setAddingId(null);
      return;
    }
    setLoading(true);
    authedFetch(`${BASE_URL}/contacts`)
      .then((r) => r.json())
      .then((d) => setContacts((d.contacts as PickerContact[]) ?? []))
      .catch(() => Alert.alert('Error', 'Could not load contacts. Please try again.'))
      .finally(() => setLoading(false));
  }, [visible]);

  // Filter: must have userId, not excluded, matches search query
  const available = contacts.filter(
    (c) =>
      c.userId !== null &&
      !excludeSet.has(c.userId!) &&
      (
        search.trim() === '' ||
        c.name.toLowerCase().includes(search.toLowerCase()) ||
        c.phone.includes(search)
      )
  );

  const handleSelect = useCallback(async (contact: PickerContact) => {
    if (!contact.userId || addingId) return;
    setAddingId(contact.userId);
    try {
      await onSelect(contact.userId, contact.name);
      onClose();
    } catch (err: unknown) {
      Alert.alert(
        'Could not add participant',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setAddingId(null);
    }
  }, [addingId, onClose, onSelect]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable onPress={() => {}} style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>

          {/* Handle */}
          <View style={styles.handle} />

          {/* Title row */}
          <View style={styles.titleRow}>
            <Text style={styles.title}>Add Participant</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Feather name="x" size={20} color="#94A3B8" />
            </Pressable>
          </View>

          {/* Search input */}
          <View style={styles.searchRow}>
            <Feather name="search" size={14} color="#64748B" />
            <TextInput
              style={styles.searchInput}
              placeholder="Search contacts…"
              placeholderTextColor="#64748B"
              value={search}
              onChangeText={setSearch}
              returnKeyType="search"
              autoFocus
            />
            {search.length > 0 && (
              <Pressable onPress={() => setSearch('')} hitSlop={8}>
                <Feather name="x" size={13} color="#64748B" />
              </Pressable>
            )}
          </View>

          {/* Contact list */}
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color="#008A44" />
              <Text style={styles.loadingText}>Loading contacts…</Text>
            </View>
          ) : (
            <FlatList
              data={available}
              keyExtractor={(item) => item.id}
              style={styles.list}
              ListEmptyComponent={() => (
                <View style={styles.center}>
                  <Feather name="user-x" size={28} color="#334155" />
                  <Text style={styles.emptyText}>
                    {search
                      ? 'No contacts match your search'
                      : 'No eligible contacts to add'}
                  </Text>
                </View>
              )}
              renderItem={({ item }) => {
                const bg      = avatarColor(item.name);
                const initial = item.name.charAt(0).toUpperCase();
                const adding  = addingId === item.userId;

                return (
                  <Pressable
                    onPress={() => handleSelect(item)}
                    disabled={!!addingId}
                    accessible
                    accessibilityLabel={`Add ${item.name} to call`}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.row,
                      {
                        opacity: adding ? 0.7 : (!!addingId ? 0.5 : pressed ? 0.8 : 1),
                      },
                    ]}
                  >
                    {/* Avatar */}
                    <View style={[styles.avatar, { backgroundColor: bg }]}>
                      <Text style={styles.avatarText}>{initial}</Text>
                    </View>

                    {/* Info */}
                    <View style={styles.rowInfo}>
                      <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                      {item.role && (
                        <Text style={styles.role}>
                          {ROLE_LABELS[item.role] ?? item.role}
                        </Text>
                      )}
                    </View>

                    {/* Add icon / spinner */}
                    {adding
                      ? <ActivityIndicator size="small" color="#008A44" />
                      : <Feather name="user-plus" size={16} color="#008A44" />
                    }
                  </Pressable>
                );
              }}
            />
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
    backgroundColor:      '#0F172A',
    borderTopLeftRadius:  24,
    borderTopRightRadius: 24,
    paddingHorizontal:    20,
    paddingTop:           12,
    maxHeight:            '80%',
  },
  handle: {
    width:           36,
    height:          4,
    borderRadius:    2,
    backgroundColor: '#334155',
    alignSelf:       'center',
    marginBottom:    18,
  },
  titleRow: {
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'space-between',
    marginBottom:   14,
  },
  title: {
    color:      '#F1F5F9',
    fontSize:   17,
    fontWeight: '700',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           10,
    backgroundColor: '#1E293B',
    borderRadius:  12,
    paddingHorizontal: 14,
    paddingVertical:   11,
    marginBottom:  14,
  },
  searchInput: {
    flex:       1,
    color:      '#F1F5F9',
    fontSize:   14,
    fontWeight: '500',
  },
  list: { maxHeight: 400 },
  center: {
    alignItems:    'center',
    paddingVertical: 36,
    gap: 10,
  },
  loadingText: { color: '#64748B', fontSize: 13 },
  emptyText:   { color: '#475569', fontSize: 13, textAlign: 'center', paddingHorizontal: 20 },
  row: {
    flexDirection:  'row',
    alignItems:     'center',
    gap:            12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
  },
  avatar: {
    width:          40,
    height:         40,
    borderRadius:   20,
    alignItems:     'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  rowInfo:    { flex: 1, gap: 2 },
  name:       { color: '#F1F5F9', fontSize: 14, fontWeight: '600' },
  role:       { color: '#64748B', fontSize: 11, fontWeight: '500' },
});
