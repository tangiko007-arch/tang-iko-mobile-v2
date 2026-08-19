import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ExpoContacts from 'expo-contacts';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { recordDiagnosticCheckpoint } from '@/services/diagnosticLogger';

// ─── API ──────────────────────────────────────────────────────────────────────

import { authedFetch, BASE_URL } from '@/services/apiClient';
import {
  CallActiveError,
  cancelCall,
  createCall,
  forceCleanupCalls,
  getCall,
  type CallType,
} from '@/services/callApi';
import {
  claimPrewarmedCallMedia,
  prepareCallMedia,
  releasePrewarmedCallMedia,
} from '@/services/prewarmedCallMedia';

export interface Contact {
  id:        string;
  name:      string;
  phone:     string;
  userId:    string | null;
  avatarUrl: string | null;
  role:      string | null;
  addedAt:   string;
}

/** A Tang Ikô user found by bulk-matching the device's phone contacts. */
interface PhoneMatch {
  userId:    string;
  name:      string;
  phone:     string;
  avatarUrl: string | null;
  role:      string | null;
}

// Deterministic avatar colours keyed to first letter
const AVATAR_COLORS = ['#008A44', '#3B82F6', '#F97316', '#8B5CF6', '#E63946', '#14B8A6', '#F59E0B'];
function avatarColor(name: string) {
  const idx = name.charCodeAt(0) % AVATAR_COLORS.length;
  return AVATAR_COLORS[idx];
}

const ROLE_LABELS: Record<string, string> = {
  deaf_user:     'Patient / Deaf User',
  doctor_nurse:  'Doctor / Nurse',
  interpreter:   'Sign Language Interpreter',
  family_member: 'Family Member',
  hearing_user:  'General / Hearing User',
};

async function fetchContacts(_token: string): Promise<Contact[]> {
  await recordDiagnosticCheckpoint('CONTACTS_API_START', {
    screen: 'contacts',
    metadata: { endpoint: '/contacts' },
  });
  const res = await authedFetch(`${BASE_URL}/contacts`);
  if (!res.ok) {
    const err = new Error('Failed to load contacts');
    await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
      screen: 'contacts',
      error: err,
      status: String(res.status),
      metadata: { phase: 'fetchContacts_http' },
    });
    throw err;
  }
  const data = await res.json();
  // Runtime validation: ensure contacts is an array with required string fields
  if (!Array.isArray(data.contacts)) {
    const err = new Error('[contacts] Expected contacts array from server');
    await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
      screen: 'contacts',
      error: err,
      metadata: { phase: 'fetchContacts_validation_envelope' },
    });
    throw err;
  }

  // Filter invalid contacts before returning — require id (string), name (string), phone (string)
  const raw = data.contacts as unknown[];
  let invalidCount = 0;
  const valid: Contact[] = [];
  for (const c of raw) {
    if (
      c !== null && typeof c === 'object' &&
      typeof (c as Record<string, unknown>).id === 'string' &&
      (c as Record<string, unknown>).id &&
      typeof (c as Record<string, unknown>).name === 'string' &&
      (c as Record<string, unknown>).name &&
      typeof (c as Record<string, unknown>).phone === 'string'
    ) {
      valid.push(c as Contact);
    } else {
      invalidCount++;
    }
  }

  await recordDiagnosticCheckpoint('CONTACTS_API_OK', {
    screen: 'contacts',
    metadata: { endpoint: '/contacts', validCount: valid.length, invalidCount },
  });

  if (invalidCount > 0) {
    await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
      screen: 'contacts',
      metadata: { phase: 'fetchContacts_invalid_items', invalidCount, validCount: valid.length },
    });
  }

  return valid;
}

async function addContact(phone: string, _token: string): Promise<Contact> {
  const res = await authedFetch(`${BASE_URL}/contacts/add`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Failed to add contact');
  return data.contact as Contact;
}

async function deleteContact(contactId: string, _token: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/contacts/${contactId}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to delete contact');
}

/** Bulk-match device phone numbers against registered Tang Ikô users. */
async function matchPhoneContacts(phones: string[]): Promise<PhoneMatch[]> {
  await recordDiagnosticCheckpoint('CONTACTS_MATCH_START', {
    screen: 'contacts',
    metadata: { endpoint: '/contacts/match', count: phones.length },
  });
  try {
    const res = await authedFetch(`${BASE_URL}/contacts/match`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ phones }),
    });
    if (!res.ok) {
      await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
        screen: 'contacts',
        status: String(res.status),
        metadata: { phase: 'matchPhoneContacts_http' },
      });
      return [];
    }
    const data = await res.json();

    // Require data.users to be an array; reject undefined/null envelope
    if (!Array.isArray(data.users)) {
      const malformedError = new Error('Contacts match response was malformed');
      await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
        screen: 'contacts',
        error: malformedError,
        metadata: { phase: 'matchPhoneContacts_validation_envelope' },
      });
      return [];
    }

    // Filter invalid match entries — require userId (string) and name (string)
    let invalidCount = 0;
    const valid: PhoneMatch[] = [];
    for (const u of data.users as unknown[]) {
      if (
        u !== null && typeof u === 'object' &&
        typeof (u as Record<string, unknown>).userId === 'string' &&
        (u as Record<string, unknown>).userId &&
        typeof (u as Record<string, unknown>).name === 'string' &&
        (u as Record<string, unknown>).name
      ) {
        valid.push(u as PhoneMatch);
      } else {
        invalidCount++;
      }
    }

    await recordDiagnosticCheckpoint('CONTACTS_MATCH_OK', {
      screen: 'contacts',
      metadata: { validCount: valid.length, invalidCount },
    });

    if (invalidCount > 0) {
      const invalidItemsError = new Error('Contacts match response contained invalid items');
      await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
        screen: 'contacts',
        error: invalidItemsError,
        metadata: { phase: 'matchPhoneContacts_invalid_items', invalidCount, validCount: valid.length },
      });
    }

    return valid;
  } catch (e) {
    await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
      screen: 'contacts',
      error: e,
      metadata: { phase: 'matchPhoneContacts_network' },
    });
    return [];
  }
}

// ─── Add Contact Modal ────────────────────────────────────────────────────────

function AddContactModal({
  visible,
  onClose,
  onAdd,
  colors,
}: {
  visible:  boolean;
  onClose:  () => void;
  onAdd:    (phone: string) => Promise<void>;
  colors:   ReturnType<typeof import('@/hooks/useColors').useColors>;
}) {
  const [phone,  setPhone]   = useState('');
  const [saving, setSaving]  = useState(false);

  useEffect(() => { if (visible) setPhone(''); }, [visible]);

  const handleAdd = async () => {
    const trimmed = phone.trim();
    if (!trimmed) {
      Alert.alert('Validation', 'Enter a phone number to search.');
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSaving(true);
    try {
      await onAdd(trimmed);
      onClose();
    } catch (err: any) {
      Alert.alert('Not Found', err?.message ?? 'No Tang Ikô user found with that number.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable onPress={() => {}} style={[styles.sheet, { backgroundColor: colors.surface }]}>
          <View style={[styles.handle, { backgroundColor: colors.border }]} />
          <Text style={[styles.sheetTitle, { color: colors.text }]}>Add Contact</Text>
          <Text style={[styles.sheetSub, { color: colors.textMuted }]}>
            Enter a Tang Ikô phone number to search and save.
          </Text>

          <View
            style={[
              styles.searchRow,
              { backgroundColor: colors.background, borderColor: colors.border },
            ]}
          >
            <Feather name="phone" size={16} color={colors.textMuted} />
            <TextInput
              style={[styles.searchInput, { color: colors.text }]}
              placeholder="+234 800 000 0000"
              placeholderTextColor={colors.textMuted}
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
              returnKeyType="search"
              onSubmitEditing={handleAdd}
              autoFocus
            />
          </View>

          <Pressable
            onPress={handleAdd}
            disabled={saving}
            style={({ pressed }) => [
              styles.addBtn,
              { backgroundColor: saving ? '#008A44AA' : '#008A44', opacity: pressed ? 0.85 : 1 },
            ]}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Feather name="user-plus" size={15} color="#FFFFFF" />
                <Text style={styles.addBtnText}>Add Contact</Text>
              </>
            )}
          </Pressable>

          <Pressable onPress={onClose} style={styles.cancelBtn}>
            <Text style={[styles.cancelText, { color: colors.textMuted }]}>Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ─── Contact Card ─────────────────────────────────────────────────────────────

function ContactCard({
  contact,
  onDelete,
  onAudioCall,
  onVideoCall,
  audioLoading,
  videoLoading,
  colors,
}: {
  contact:      Contact;
  onDelete:     (c: Contact) => void;
  onAudioCall:  (c: Contact) => void;
  onVideoCall:  (c: Contact) => void;
  audioLoading: boolean;
  videoLoading: boolean;
  colors:       ReturnType<typeof import('@/hooks/useColors').useColors>;
}) {
  const bg       = avatarColor(contact.name);
  const initials = contact.name
    .split(' ')
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const anyLoading = audioLoading || videoLoading;

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {/* Avatar */}
      <View style={[styles.avatar, { backgroundColor: bg }]}>
        <Text style={styles.avatarText}>{initials}</Text>
      </View>

      {/* Info */}
      <View style={styles.cardInfo}>
        <Text style={[styles.cardName, { color: colors.text }]} numberOfLines={1}>
          {contact.name}
        </Text>
        <Text style={[styles.cardPhone, { color: colors.textMuted }]}>{contact.phone}</Text>
        {contact.role ? (
          <Text style={[styles.cardRole, { color: '#008A44' }]}>
            {ROLE_LABELS[contact.role] ?? contact.role}
          </Text>
        ) : null}

        {/* Call action buttons */}
        <View style={styles.callBtns}>
          <Pressable
            onPress={() => {
              if (anyLoading) return;
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onAudioCall(contact);
            }}
            disabled={anyLoading}
            style={({ pressed }) => [
              styles.callBtn,
              styles.audioBtn,
              { opacity: anyLoading ? 0.55 : pressed ? 0.75 : 1 },
            ]}
          >
            {audioLoading ? (
              <ActivityIndicator size="small" color="#FFFFFF" style={{ width: 13, height: 13 }} />
            ) : (
              <Feather name="phone" size={13} color="#FFFFFF" />
            )}
            <Text style={styles.callBtnText}>{audioLoading ? 'Starting…' : 'Audio'}</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              if (anyLoading) return;
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onVideoCall(contact);
            }}
            disabled={anyLoading}
            style={({ pressed }) => [
              styles.callBtn,
              styles.videoBtn,
              { opacity: anyLoading ? 0.55 : pressed ? 0.75 : 1 },
            ]}
          >
            {videoLoading ? (
              <ActivityIndicator size="small" color="#FFFFFF" style={{ width: 13, height: 13 }} />
            ) : (
              <Feather name="video" size={13} color="#FFFFFF" />
            )}
            <Text style={styles.callBtnText}>{videoLoading ? 'Starting…' : 'Video'}</Text>
          </Pressable>
        </View>
      </View>

      {/* Delete */}
      <Pressable
        onPress={() => onDelete(contact)}
        hitSlop={8}
        disabled={anyLoading}
        style={({ pressed }) => [styles.deleteBtn, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Feather name="trash-2" size={16} color="#E63946" />
      </Pressable>
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function ContactsScreen() {
  const colors       = useColors();
  const insets       = useSafeAreaInsets();
  const { session }  = useAuth();
  const router       = useRouter();

  const [contacts,   setContacts]   = useState<Contact[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [search,     setSearch]     = useState('');
  const [addVisible, setAddVisible] = useState(false);
  // Per-contact call loading: key = `${contactId}-audio` or `${contactId}-video`
  const [callingKey, setCallingKey] = useState<string | null>(null);
  const callAttemptSequenceRef = useRef(0);
  const activeCallAttemptRef = useRef<{ id: number; transferred: boolean } | null>(null);

  // ── Phone contact auto-sync ──────────────────────────────────────────────
  const [phoneMatches,     setPhoneMatches]     = useState<PhoneMatch[]>([]);
  const [phoneSyncLoading, setPhoneSyncLoading] = useState(false);

  const topPad    = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  // These run only after the route module and its first React commit succeeded.
  // Keeping them out of module evaluation preserves the root first-frame guard.
  useEffect(() => {
    void (async () => {
      await recordDiagnosticCheckpoint('CONTACTS_INIT', { screen: 'contacts' });
      await recordDiagnosticCheckpoint('CONTACTS_ROUTE_IMPORT_OK', { screen: 'contacts' });
      await recordDiagnosticCheckpoint('CONTACTS_MOUNT', { screen: 'contacts' });
    })();
  }, []);

  // ── Load contacts ──────────────────────────────────────────────────────────
  const loadContacts = useCallback(async () => {
    const token = session?.accessToken ?? '';
    setLoading(true);
    try {
      const data = await fetchContacts(token);
      setContacts(data);
      await recordDiagnosticCheckpoint('CONTACTS_LOAD_SUCCESS', {
        screen: 'contacts',
        metadata: { contactCount: data.length },
      });
      // CONTACTS_RENDER_READY recorded in a post-commit effect (see below)
    } catch (err) {
      await recordDiagnosticCheckpoint('CONTACTS_LOAD_FAIL', {
        screen: 'contacts',
        error: err,
      });
      await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
        screen: 'contacts',
        error: err,
        metadata: { phase: 'loadContacts' },
      });
      Alert.alert('Error', 'Could not load contacts. Pull to refresh.');
    } finally {
      setLoading(false);
    }
  }, [session?.accessToken]);

  useEffect(() => { loadContacts(); }, [loadContacts]);

  // ── CONTACTS_RENDER_READY — post-commit effect fires after contacts are committed to state ──
  useEffect(() => {
    if (!loading && contacts.length >= 0) {
      void recordDiagnosticCheckpoint('CONTACTS_RENDER_READY', {
        screen: 'contacts',
        metadata: { contactCount: contacts.length },
      });
    }
  // Only fire when loading transitions to false (data is committed)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // ── Phone contact auto-sync (WhatsApp-style) ──────────────────────────────
  // Requests contacts permission, reads device phone numbers, and bulk-matches
  // them against Tang Ikô registered users via POST /api/contacts/match.
  const syncPhoneContacts = useCallback(async () => {
    if (!session?.accessToken) return;
    setPhoneSyncLoading(true);
    try {
      await recordDiagnosticCheckpoint('CONTACTS_PERMISSION_START', {
        screen: 'contacts',
        metadata: { permission: 'contacts' },
      });
      await recordDiagnosticCheckpoint('CONTACTS_PERM_REQ', {
        screen: 'contacts',
        metadata: { permission: 'contacts' },
      });
      const { status } = await ExpoContacts.requestPermissionsAsync();
      await recordDiagnosticCheckpoint('CONTACTS_PERMISSION_RESULT', {
        screen: 'contacts',
        status,
        metadata: { permission: 'contacts' },
      });
      if (status !== 'granted') return;

      await recordDiagnosticCheckpoint('CONTACTS_DEVICE_READ_START', {
        screen: 'contacts',
        metadata: { source: 'ExpoContacts' },
      });
      const result = await ExpoContacts.getContactsAsync({
        fields: [ExpoContacts.Fields.PhoneNumbers],
      });
      await recordDiagnosticCheckpoint('CONTACTS_DEVICE_READ_OK', {
        screen: 'contacts',
        metadata: { deviceContactCount: result.data.length },
      });

      const phones: string[] = [];
      for (const c of result.data) {
        for (const pn of c.phoneNumbers ?? []) {
          if (pn.number) phones.push(pn.number);
        }
      }
      if (phones.length === 0) return;

      const matches = await matchPhoneContacts(phones.slice(0, 500));
      setPhoneMatches(matches);
    } catch (e) {
      await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
        screen: 'contacts',
        error: e,
        metadata: { phase: 'syncPhoneContacts' },
      });
      console.warn('[contacts] phone sync error:', e);
    } finally {
      setPhoneSyncLoading(false);
    }
  }, [session?.accessToken]);

  // Run once on mount — alongside the manual contacts fetch
  useEffect(() => { void syncPhoneContacts(); }, [syncPhoneContacts]);

  // Abandon any in-flight call initiation when this tab loses focus. A late
  // createCall response is ignored and cancelled by the handler that started it.
  useFocusEffect(
    useCallback(() => {
      // Clear abandoned sessions when returning to Contacts, before the user
      // starts another call from this screen.
      void forceCleanupCalls().catch((error) => {
        console.warn('[contacts] Stale call cleanup failed:', error);
      });

      return () => {
        const attempt = activeCallAttemptRef.current;
        activeCallAttemptRef.current = null;
        if (attempt && !attempt.transferred) {
          releasePrewarmedCallMedia();
        }
        setCallingKey(null);
      };
    }, []),
  );

  // ── Add contact ────────────────────────────────────────────────────────────
  const handleAdd = useCallback(async (phone: string) => {
    const token  = session?.accessToken ?? '';
    const result = await addContact(phone, token);
    setContacts((prev) => {
      const exists = prev.find((c) => c.id === result.id);
      return exists
        ? prev.map((c) => (c.id === result.id ? result : c))
        : [result, ...prev];
    });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [session?.accessToken]);

  // ── Delete contact ─────────────────────────────────────────────────────────
  const handleDelete = useCallback((contact: Contact) => {
    Alert.alert(
      'Remove contact',
      `Remove ${contact.name} from your contacts?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            const token = session?.accessToken ?? '';
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            try {
              await deleteContact(contact.id, token);
              setContacts((prev) => prev.filter((c) => c.id !== contact.id));
            } catch {
              Alert.alert('Error', 'Could not remove contact. Try again.');
            }
          },
        },
      ]
    );
  }, [session?.accessToken]);

  // ── Call handlers ──────────────────────────────────────────────────────────

  const showCallError = useCallback(
    (
      error: unknown,
      attemptedType: CallType,
      retryCall: () => Promise<void>,
    ) => {
      releasePrewarmedCallMedia();

      if (error instanceof CallActiveError) {
        const activeCallId = error.callId;
        Alert.alert(
          'Call Already Active',
          'You have an active or un-ended call session. Would you like to Rejoin or Cancel the previous call?',
          [
            {
              text: 'Rejoin Call',
              onPress: async () => {
                let activeType = attemptedType;
                try {
                  const activeCall = await getCall(activeCallId);
                  activeType = activeCall.callType;
                } catch (fetchError) {
                  console.warn('[contacts] Could not refresh active call:', fetchError);
                }
                void prepareCallMedia(activeType, activeCallId).catch((mediaError) => {
                  console.warn('[contacts] active call media preparation failed:', mediaError);
                });
                router.push({
                  pathname: '/call/room',
                  params: { callId: activeCallId, callType: activeType },
                });
              },
            },
            {
              text: 'Cancel Previous Call',
              style: 'destructive',
              onPress: async () => {
                try {
                  await cancelCall(activeCallId);
                  // The explicit cancel handles a fresh active call; the
                  // force-cleanup also clears any sibling ghost sessions
                  // left by a prior crash before retrying.
                  await forceCleanupCalls();
                  await retryCall();
                } catch (cancelError) {
                  console.warn('[contacts] Could not cancel active call:', cancelError);
                  Alert.alert(
                    'Could not cancel previous call',
                    'Please try again before starting a new call.',
                  );
                }
              },
            },
            { text: 'Dismiss', style: 'cancel' },
          ],
        );
        return;
      }

      Alert.alert(
        'Call failed',
        'Could not start the call. Please check your connection and try again.',
      );
      console.warn('[contacts] createCall error:', error);
    },
    [router],
  );

  /** Shared initiator — creates the DB call then navigates with real callId. */
  const initiateCall: (contact: Contact, callType: CallType) => Promise<void> = useCallback(
    async (contact: Contact, callType: CallType): Promise<void> => {
      const key = `${contact.id}-${callType}`;

      // Prevent double-tap
      if (callingKey !== null) return;

      // Guard: contact must be a registered Tang Ikô user (has users.id)
      if (!contact.userId) {
        Alert.alert(
          'Cannot call',
          `${contact.name} is not linked to a Tang Ikô account.`
        );
        return;
      }

      // Guard: prevent self-call in UI (backend also rejects it)
      if (contact.userId === session?.user.id) {
        Alert.alert('Cannot call', 'You cannot call yourself.');
        return;
      }

      const attempt = {
        id: ++callAttemptSequenceRef.current,
        transferred: false,
      };
      activeCallAttemptRef.current = attempt;
      setCallingKey(key);

      try {
        // VIDEO_CALL_PRESSED — awaited before prewarm; no contact/user IDs in metadata
        if (callType === 'video') {
          await recordDiagnosticCheckpoint('VIDEO_CALL_PRESSED', {
            screen: 'contacts',
            callType,
          });
        }

        void prepareCallMedia(callType).catch((mediaError) => {
          console.warn('[contacts] media preparation failed:', mediaError);
        });

        const call = await createCall(callType, [contact.userId]);
        if (activeCallAttemptRef.current?.id !== attempt.id) {
          await cancelCall(call.id).catch((cancelError) => {
            console.warn('[contacts] Could not cancel abandoned call:', cancelError);
          });
          return;
        }
        claimPrewarmedCallMedia(call.id);
        attempt.transferred = true;
        // Navigate with the real DB call ID
        router.push({
          pathname: '/call/room',
          params: { callId: call.id, callType: call.callType ?? callType },
        });
      } catch (err: unknown) {
        if (activeCallAttemptRef.current?.id !== attempt.id) return;
        await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
          screen: 'contacts',
          callType,
          error: err,
          metadata: { phase: 'createCall' },
        });
        showCallError(err, callType, () => initiateCall(contact, callType));
      } finally {
        if (activeCallAttemptRef.current?.id === attempt.id) {
          activeCallAttemptRef.current = null;
          setCallingKey(null);
        }
      }
    },
    [callingKey, session?.user.id, router, showCallError]
  );

  const handleAudioCall = useCallback(
    (contact: Contact) => initiateCall(contact, 'audio'),
    [initiateCall]
  );

  const handleVideoCall = useCallback(
    (contact: Contact) => initiateCall(contact, 'video'),
    [initiateCall]
  );

  // ── Call a phone-matched user (not yet saved as a contact) ────────────────
  const initiatePhoneMatch: (match: PhoneMatch, callType: CallType) => Promise<void> = useCallback(
    async (match: PhoneMatch, callType: CallType): Promise<void> => {
      const key = `${match.userId}-${callType}`;
      if (callingKey !== null) return;
      if (match.userId === session?.user.id) {
        Alert.alert('Cannot call', 'You cannot call yourself.');
        return;
      }
      const attempt = {
        id: ++callAttemptSequenceRef.current,
        transferred: false,
      };
      activeCallAttemptRef.current = attempt;
      setCallingKey(key);

      try {
        // VIDEO_CALL_PRESSED — awaited before prewarm; no match user IDs in metadata
        if (callType === 'video') {
          await recordDiagnosticCheckpoint('VIDEO_CALL_PRESSED', {
            screen: 'contacts',
            callType,
            metadata: { source: 'phoneMatch' },
          });
        }

        void prepareCallMedia(callType).catch((mediaError) => {
          console.warn('[contacts] media preparation failed:', mediaError);
        });

        const call = await createCall(callType, [match.userId]);
        if (activeCallAttemptRef.current?.id !== attempt.id) {
          await cancelCall(call.id).catch((cancelError) => {
            console.warn('[contacts] Could not cancel abandoned call:', cancelError);
          });
          return;
        }
        claimPrewarmedCallMedia(call.id);
        attempt.transferred = true;
        router.push({
          pathname: '/call/room',
          params:   { callId: call.id, callType: call.callType ?? callType },
        });
      } catch (error: unknown) {
        if (activeCallAttemptRef.current?.id !== attempt.id) return;
        await recordDiagnosticCheckpoint('CONTACTS_ERROR', {
          screen: 'contacts',
          callType,
          error,
          metadata: { phase: 'createCall_phoneMatch' },
        });
        showCallError(error, callType, () => initiatePhoneMatch(match, callType));
      } finally {
        if (activeCallAttemptRef.current?.id === attempt.id) {
          activeCallAttemptRef.current = null;
          setCallingKey(null);
        }
      }
    },
    [callingKey, session?.user.id, router, showCallError]
  );

  // ── Filter by search ───────────────────────────────────────────────────────
  const filtered = search.trim()
    ? contacts.filter(
        (c) =>
          c.name.toLowerCase().includes(search.toLowerCase()) ||
          c.phone.includes(search)
      )
    : contacts;

  // Phone matches filtered to exclude contacts already saved manually
  const existingUserIds = new Set(
    contacts.map((c) => c.userId).filter((id): id is string => id !== null)
  );
  const visiblePhoneMatches = phoneMatches.filter((m) => !existingUserIds.has(m.userId));

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Contacts</Text>
        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setAddVisible(true);
          }}
          style={[styles.addFab, { backgroundColor: colors.primary }]}
        >
          <Feather name="user-plus" size={17} color="#FFFFFF" />
        </Pressable>
      </View>

      {/* Search bar */}
      <View
        style={[
          styles.searchBar,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Feather name="search" size={16} color={colors.textMuted} />
        <TextInput
          style={[styles.searchText, { color: colors.text }]}
          placeholder="Search by name or phone…"
          placeholderTextColor={colors.textMuted}
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        {search.length > 0 && (
          <Pressable onPress={() => setSearch('')} hitSlop={8}>
            <Feather name="x" size={14} color={colors.textMuted} />
          </Pressable>
        )}
      </View>

      {/* Count badge */}
      {!loading && (
        <View style={styles.countRow}>
          <Text style={[styles.countText, { color: colors.textMuted }]}>
            {filtered.length} {filtered.length === 1 ? 'contact' : 'contacts'}
          </Text>
        </View>
      )}

      {/* Loading */}
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          onRefresh={loadContacts}
          refreshing={loading}
          ListHeaderComponent={() => {
            if (!phoneSyncLoading && visiblePhoneMatches.length === 0) return null;
            return (
              <View style={styles.phoneSection}>
                {phoneSyncLoading ? (
                  <View style={styles.phoneSync}>
                    <ActivityIndicator color={colors.primary} size="small" />
                    <Text style={[styles.phoneSyncText, { color: colors.textMuted }]}>
                      Finding contacts on Tang Ikô…
                    </Text>
                  </View>
                ) : (
                  <>
                    <View style={styles.phoneSectionHeader}>
                      <Feather name="user-check" size={14} color={colors.primary} />
                      <Text style={[styles.phoneSectionTitle, { color: colors.primary }]}>
                        Registered on Tang Ikô ({visiblePhoneMatches.length})
                      </Text>
                    </View>
                    {visiblePhoneMatches.map((match) => {
                      const bg       = avatarColor(match.name);
                      const initials = match.name
                        .split(' ')
                        .map((w) => w[0] ?? '')
                        .join('')
                        .toUpperCase()
                        .slice(0, 2);
                      const audioLoading = callingKey === `${match.userId}-audio`;
                      const videoLoading = callingKey === `${match.userId}-video`;
                      const anyLoading   = audioLoading || videoLoading;
                      return (
                        <View
                          key={match.userId}
                          style={[styles.phoneCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
                        >
                          <View style={[styles.avatar, { backgroundColor: bg }]}>
                            <Text style={styles.avatarText}>{initials}</Text>
                          </View>
                          <View style={styles.cardInfo}>
                            <Text style={[styles.cardName, { color: colors.text }]} numberOfLines={1}>
                              {match.name}
                            </Text>
                            <Text style={[styles.cardPhone, { color: colors.textMuted }]}>{match.phone}</Text>
                            {match.role ? (
                              <Text style={[styles.cardRole, { color: '#008A44' }]}>
                                {ROLE_LABELS[match.role] ?? match.role}
                              </Text>
                            ) : null}
                            <View style={styles.callBtns}>
                              <Pressable
                                onPress={() => { if (!anyLoading) void initiatePhoneMatch(match, 'audio'); }}
                                disabled={anyLoading}
                                style={({ pressed }) => [
                                  styles.callBtn, styles.audioBtn,
                                  { opacity: anyLoading ? 0.55 : pressed ? 0.75 : 1 },
                                ]}
                              >
                                {audioLoading
                                  ? <ActivityIndicator size="small" color="#FFFFFF" style={{ width: 13, height: 13 }} />
                                  : <Feather name="phone" size={13} color="#FFFFFF" />}
                                <Text style={styles.callBtnText}>{audioLoading ? 'Starting…' : 'Audio'}</Text>
                              </Pressable>
                              <Pressable
                                onPress={() => {
                                  if (!anyLoading) {
                                    void initiatePhoneMatch(match, 'video');
                                  }
                                }}
                                disabled={anyLoading}
                                style={({ pressed }) => [
                                  styles.callBtn, styles.videoBtn,
                                  { opacity: anyLoading ? 0.55 : pressed ? 0.75 : 1 },
                                ]}
                              >
                                {videoLoading
                                  ? <ActivityIndicator size="small" color="#FFFFFF" style={{ width: 13, height: 13 }} />
                                  : <Feather name="video" size={13} color="#FFFFFF" />}
                                <Text style={styles.callBtnText}>{videoLoading ? 'Starting…' : 'Video'}</Text>
                              </Pressable>
                            </View>
                          </View>
                        </View>
                      );
                    })}
                    <View style={[styles.phoneDivider, { backgroundColor: colors.border }]} />
                  </>
                )}
              </View>
            );
          }}
          contentContainerStyle={[
            styles.list,
            { paddingBottom: bottomPad + (Platform.OS === 'web' ? 34 : 90) },
          ]}
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
          )}
          renderItem={({ item }) => (
            <ContactCard
              contact={item}
              onDelete={handleDelete}
              onAudioCall={handleAudioCall}
              onVideoCall={handleVideoCall}
              audioLoading={callingKey === `${item.id}-audio`}
              videoLoading={callingKey === `${item.id}-video`}
              colors={colors}
            />
          )}
          ListEmptyComponent={() => (
            <View style={styles.empty}>
              <Feather name="users" size={36} color={colors.textMuted} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>
                {search ? 'No results' : 'No contacts yet'}
              </Text>
              <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                {search
                  ? `No contacts matching "${search}"`
                  : 'Tap + to add a Tang Ikô user as a contact.'}
              </Text>
            </View>
          )}
        />
      )}

      {/* Add Contact Modal */}
      <AddContactModal
        visible={addVisible}
        onClose={() => setAddVisible(false)}
        onAdd={handleAdd}
        colors={colors}
      />
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom:  14,
  },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  addFab: {
    width:  40,
    height: 40,
    borderRadius: 20,
    alignItems:     'center',
    justifyContent: 'center',
  },

  // Search bar
  searchBar: {
    flexDirection: 'row',
    alignItems:    'center',
    gap: 10,
    marginHorizontal: 16,
    marginBottom:  12,
    borderRadius:  12,
    borderWidth:   1,
    paddingHorizontal: 14,
    paddingVertical:   11,
  },
  searchText: { flex: 1, fontSize: 14, fontWeight: '500' },

  countRow: { paddingHorizontal: 16, marginBottom: 6 },
  countText: { fontSize: 11, fontWeight: '500' },

  // Phone match section
  phoneSection:      { marginBottom: 4 },
  phoneSync: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           8,
    paddingVertical:   10,
    paddingHorizontal: 4,
  },
  phoneSyncText:     { fontSize: 12, fontWeight: '500' },
  phoneSectionHeader: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           6,
    paddingVertical: 8,
    marginBottom:    2,
  },
  phoneSectionTitle: { fontSize: 12, fontWeight: '700', letterSpacing: 0.3 },
  phoneCard: {
    flexDirection:     'row',
    alignItems:        'flex-start',
    gap:               12,
    paddingVertical:   12,
    paddingHorizontal: 14,
    borderRadius:      12,
    borderWidth:       1,
    marginBottom:      6,
  },
  phoneDivider: { height: 1, marginTop: 8, marginBottom: 12 },

  // List
  list:      { paddingHorizontal: 16 },
  separator: { height: 1 },

  // Card
  card: {
    flexDirection: 'row',
    alignItems:    'flex-start',
    gap:           12,
    paddingVertical:   14,
    paddingHorizontal: 14,
    borderRadius:  14,
  },
  avatar: {
    width:  46,
    height: 46,
    borderRadius: 23,
    alignItems:     'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  avatarText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  cardInfo:   { flex: 1, gap: 2 },
  cardName:   { fontSize: 15, fontWeight: '700' },
  cardPhone:  { fontSize: 12, fontWeight: '500' },
  cardRole:   { fontSize: 11, fontWeight: '600', marginTop: 1 },

  // Call buttons
  callBtns: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  callBtn: {
    flexDirection:  'row',
    alignItems:     'center',
    gap:            5,
    borderRadius:   8,
    paddingHorizontal: 10,
    paddingVertical:    6,
  },
  audioBtn: { backgroundColor: '#008A44' },
  videoBtn: { backgroundColor: '#F97316' },
  callBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },

  deleteBtn: { padding: 4, marginTop: 4 },

  // Empty state
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  empty:  { alignItems: 'center', paddingTop: 60, gap: 8 },
  emptyTitle: { fontSize: 16, fontWeight: '700', marginTop: 4 },
  emptyText:  { fontSize: 13, fontWeight: '500', textAlign: 'center', paddingHorizontal: 32 },

  // Modal
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius:  24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingBottom:     48,
    paddingTop:        12,
  },
  handle: {
    width:  36,
    height: 4,
    borderRadius: 2,
    alignSelf:    'center',
    marginBottom: 18,
  },
  sheetTitle: { fontSize: 18, fontWeight: '800', marginBottom: 6 },
  sheetSub:   { fontSize: 13, fontWeight: '500', marginBottom: 20 },

  searchRow: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           10,
    borderRadius:  12,
    borderWidth:   1,
    paddingHorizontal: 14,
    paddingVertical:   12,
    marginBottom:  20,
  },
  searchInput: { flex: 1, fontSize: 15, fontWeight: '500' },

  addBtn: {
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'center',
    gap:            8,
    borderRadius:   14,
    paddingVertical: 15,
  },
  addBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  cancelBtn:  { alignItems: 'center', paddingVertical: 14 },
  cancelText: { fontSize: 14, fontWeight: '600' },
});
