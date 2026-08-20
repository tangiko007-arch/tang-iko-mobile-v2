/**
 * find-interpreter.tsx
 *
 * HOTFIX-003 — Real "Find an Interpreter" screen.
 *
 * Fetches approved, available interpreters from GET /api/interpreters/immediate
 * and lets the user start an Audio Call or Video Call by calling
 * POST /api/calls with the interpreter's real users.id UUID.
 *
 * Does NOT use scheduling, seeds, mocks, or the booking endpoint.
 * Does NOT generate callId or LiveKit room names client-side.
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  ActivityIndicator,
  Alert,
  StyleSheet,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { useFocusEffect, useRouter } from 'expo-router';

import { useColors } from '@/hooks/useColors';
import { getImmediateInterpreters, ImmediateInterpreter } from '@/services/interpreterApi';
import { createCall, cancelCall, CallActiveError, CallType } from '@/services/callApi';
import { recordDiagnosticCheckpoint } from '@/services/diagnosticLogger';
import {
  claimPrewarmedCallMedia,
  prepareCallMedia,
  releasePrewarmedCallMedia,
} from '@/services/prewarmedCallMedia';

// ─── Avatar helper ────────────────────────────────────────────────────────────

function initials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return fullName.trim().charAt(0).toUpperCase();
}

// ─── Interpreter Card ─────────────────────────────────────────────────────────

interface CardProps {
  interpreter: ImmediateInterpreter;
  callingId: string | null;
  callingType: CallType | null;
  onCall: (interpreter: ImmediateInterpreter, type: CallType) => void;
  colors: ReturnType<typeof useColors>;
}

function InterpreterCard({ interpreter, callingId, callingType, onCall, colors }: CardProps) {
  const isThisCallingAudio =
    callingId === interpreter.id && callingType === 'audio';
  const isThisCallingVideo =
    callingId === interpreter.id && callingType === 'video';
  const anyCallInProgress = callingId !== null;

  const locationParts = [interpreter.lga, interpreter.state].filter(Boolean);
  const locationText  = locationParts.length > 0 ? locationParts.join(', ') : null;

  return (
    <View
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
      accessible={true}
      accessibilityLabel={`Interpreter ${interpreter.fullName}${locationText ? `, ${locationText}` : ''}, available`}
    >
      {/* Avatar + info row */}
      <View style={styles.cardHeader}>
        <View
          style={[styles.avatar, { backgroundColor: colors.primary + '33' }]}
          accessibilityElementsHidden={true}
          importantForAccessibility="no"
        >
          <Text style={[styles.avatarText, { color: colors.primary }]}>
            {initials(interpreter.fullName)}
          </Text>
        </View>

        <View style={styles.cardInfo}>
          <Text
            style={[styles.cardName, { color: colors.text }]}
            numberOfLines={1}
          >
            {interpreter.fullName}
          </Text>

          {locationText ? (
            <Text
              style={[styles.cardLocation, { color: colors.textMuted }]}
              numberOfLines={1}
            >
              <Feather name="map-pin" size={11} color={colors.textMuted} />{' '}
              {locationText}
            </Text>
          ) : null}

          <View
            style={[styles.availabilityPill, { backgroundColor: '#16A34A22', borderColor: '#16A34A55' }]}
            accessibilityLabel="Available now"
          >
            <View style={[styles.availabilityDot, { backgroundColor: '#16A34A' }]} />
            <Text style={[styles.availabilityText, { color: '#16A34A' }]}>Available now</Text>
          </View>
        </View>
      </View>

      {/* Call buttons */}
      <View style={styles.cardButtons}>
        {/* Audio Call */}
        <Pressable
          onPress={() => onCall(interpreter, 'audio')}
          disabled={anyCallInProgress}
          style={({ pressed }) => [
            styles.callBtn,
            styles.audioBtn,
            {
              opacity: anyCallInProgress ? 0.5 : pressed ? 0.8 : 1,
              transform: [{ scale: pressed && !anyCallInProgress ? 0.97 : 1 }],
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel={
            isThisCallingAudio
              ? 'Starting audio call…'
              : `Audio call with ${interpreter.fullName}`
          }
          accessibilityState={{ disabled: anyCallInProgress, busy: isThisCallingAudio }}
        >
          {isThisCallingAudio ? (
            <>
              <ActivityIndicator size="small" color="#FFFFFF" />
              <Text style={styles.callBtnText}>Starting…</Text>
            </>
          ) : (
            <>
              <Feather name="phone" size={16} color="#FFFFFF" />
              <Text style={styles.callBtnText}>Audio Call</Text>
            </>
          )}
        </Pressable>

        {/* Video Call */}
        <Pressable
          onPress={() => onCall(interpreter, 'video')}
          disabled={anyCallInProgress}
          style={({ pressed }) => [
            styles.callBtn,
            styles.videoBtn,
            {
              opacity: anyCallInProgress ? 0.5 : pressed ? 0.8 : 1,
              transform: [{ scale: pressed && !anyCallInProgress ? 0.97 : 1 }],
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel={
            isThisCallingVideo
              ? 'Starting video call…'
              : `Video call with ${interpreter.fullName}`
          }
          accessibilityState={{ disabled: anyCallInProgress, busy: isThisCallingVideo }}
        >
          {isThisCallingVideo ? (
            <>
              <ActivityIndicator size="small" color="#FFFFFF" />
              <Text style={styles.callBtnText}>Starting…</Text>
            </>
          ) : (
            <>
              <Feather name="video" size={16} color="#FFFFFF" />
              <Text style={styles.callBtnText}>Video Call</Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function FindInterpreterScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colors = useColors();

  const [interpreters, setInterpreters] = useState<ImmediateInterpreter[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState<string | null>(null);

  /** The interpreter currently being called (prevents double-tap). */
  const [callingId,   setCallingId]   = useState<string | null>(null);
  const [callingType, setCallingType] = useState<CallType | null>(null);
  const callAttemptSequenceRef = useRef(0);
  const activeCallAttemptRef = useRef<{ id: number; transferred: boolean } | null>(null);
  const interpreterLoadSequenceRef = useRef(0);

  useEffect(() => {
    void recordDiagnosticCheckpoint('INTERPRETER_MOUNT', { screen: 'find-interpreter' });
  }, []);

  // ── INTERPRETER_RENDER_READY — post-commit effect fires after interpreters committed ──
  // Only fires when loading transitions to false (data set in state)
  useEffect(() => {
    if (!loading) {
      void recordDiagnosticCheckpoint('INTERPRETER_RENDER_READY', {
        screen: 'find-interpreter',
        metadata: { count: interpreters.length },
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // Shared instrumented loader — used by focus effect, refresh button, and retry.
  // interpreterApi emits INTERPRETER_API_START/OK and INTERPRETER_DATA_VALID itself.
  const loadInterpreters = useCallback(async () => {
    const loadSequence = ++interpreterLoadSequenceRef.current;
    setLoading(true);
    setError(null);
    try {
      await recordDiagnosticCheckpoint('INTERPRETER_FETCH_START', {
        screen: 'find-interpreter',
      });
      const list = await getImmediateInterpreters();
      if (interpreterLoadSequenceRef.current !== loadSequence) return;
      setInterpreters(list);
      await recordDiagnosticCheckpoint('INTERPRETER_FETCH_SUCCESS', {
        screen: 'find-interpreter',
        metadata: { count: list.length },
      });
      // INTERPRETER_RENDER_READY fires post-commit via the effect above
    } catch (err) {
      if (interpreterLoadSequenceRef.current !== loadSequence) return;
      const msg = err instanceof Error ? err.message : 'Network error';
      setError(msg);
      await recordDiagnosticCheckpoint('INTERPRETER_ERROR', {
        screen: 'find-interpreter',
        error: err,
        metadata: { phase: 'loadInterpreters' },
      });
    } finally {
      if (interpreterLoadSequenceRef.current === loadSequence) {
        setLoading(false);
      }
    }
  }, []);

  // ── Load interpreters on every focus (handles return from call) ────────────
  useFocusEffect(
    useCallback(() => {
      void loadInterpreters();
      return () => {
        interpreterLoadSequenceRef.current += 1;
      };
    }, [loadInterpreters])
  );

  useFocusEffect(
    useCallback(() => () => {
      const attempt = activeCallAttemptRef.current;
      activeCallAttemptRef.current = null;
      if (attempt && !attempt.transferred) {
        releasePrewarmedCallMedia();
      }
      setCallingId(null);
      setCallingType(null);
    }, []),
  );

  // ── Start a call ────────────────────────────────────────────────────────────
  async function handleCall(interpreter: ImmediateInterpreter, type: CallType) {
    if (callingId !== null) return; // double-tap guard

    const attempt = {
      id: ++callAttemptSequenceRef.current,
      transferred: false,
    };
    activeCallAttemptRef.current = attempt;
    setCallingId(interpreter.id);
    setCallingType(type);

    try {
      // VIDEO_CALL_PRESSED — awaited before prewarm; no interpreter ID in metadata
      if (type === 'video') {
        await recordDiagnosticCheckpoint('VIDEO_CALL_PRESSED', {
          screen: 'find-interpreter',
          callType: type,
        });
      }

      void prepareCallMedia(type).catch((mediaError) => {
        console.warn('[find-interpreter] media preparation failed:', mediaError);
      });

      const call = await createCall(type, [interpreter.id]);
      if (activeCallAttemptRef.current?.id !== attempt.id) {
        await cancelCall(call.id).catch((cancelError) => {
          console.warn('[find-interpreter] Could not cancel abandoned call:', cancelError);
        });
        return;
      }
      claimPrewarmedCallMedia(call.id);
      attempt.transferred = true;
      // Navigate to the call room with the REAL callId from the backend.
      // Pass callType so the room screen can show "Starting audio/video call…"
      // immediately (Phase 9), before getCall() resolves from the server.
      router.push({
        pathname: '/call/room',
        params:   { callId: call.id, callType: call.callType ?? type },
      });
    } catch (err) {
      if (activeCallAttemptRef.current?.id !== attempt.id) return;
      await recordDiagnosticCheckpoint('INTERPRETER_ERROR', {
        screen: 'find-interpreter',
        callType: type,
        error: err,
        metadata: { phase: 'createCall' },
      });
      releasePrewarmedCallMedia();
      if (err instanceof CallActiveError) {
        // Phase 6: structured 409 — offer to return to the blocking call or cancel it.
        const activeCallId = err.callId;
        Alert.alert(
          'Call already in progress',
          'You have an active call. Would you like to return to it, or cancel it and start a new one?',
          [
            {
              text: 'Return to Call',
              onPress: () => {
                void prepareCallMedia(type, activeCallId).catch((mediaError) => {
                  console.warn('[find-interpreter] active call media preparation failed:', mediaError);
                });
                router.push({
                  pathname: '/call/room',
                  params:   { callId: activeCallId, callType: type },
                });
              },
            },
            {
              text: 'Cancel Previous Call',
              style: 'destructive',
              onPress: async () => {
                try {
                  await cancelCall(activeCallId);
                  // Retry — the blocking call is now cancelled
                  await handleCall(interpreter, type);
                } catch {
                  Alert.alert('Error', 'Could not cancel the previous call. Please try again.');
                }
              },
            },
            { text: 'Dismiss', style: 'cancel' },
          ],
        );
      } else {
        const msg = err instanceof Error ? err.message : 'Unknown error';
        Alert.alert(
          'Could Not Start Call',
          msg || 'An error occurred starting the call. Please try again.',
          [{ text: 'OK' }],
        );
      }
    } finally {
      if (activeCallAttemptRef.current?.id === attempt.id) {
        activeCallAttemptRef.current = null;
        setCallingId(null);
        setCallingType(null);
      }
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  const topPad    = Platform.OS === 'web' ? 24 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 24 : insets.bottom + 24;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View
        style={[styles.header, { paddingTop: topPad + 12, borderBottomColor: colors.border }]}
        accessibilityRole="header"
      >
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, { opacity: pressed ? 0.6 : 1 }]}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={12}
        >
          <Feather name="arrow-left" size={22} color={colors.text} />
        </Pressable>

        <View style={styles.headerTitle}>
          <Text style={[styles.headerText, { color: colors.text }]}>Find an Interpreter</Text>
          <Text style={[styles.headerSub, { color: colors.textMuted }]}>
            Available interpreters right now
          </Text>
        </View>

        {/* Refresh button */}
        {!loading && (
          <Pressable
            onPress={() => void loadInterpreters()}
            style={({ pressed }) => [styles.refreshBtn, { opacity: pressed ? 0.6 : 1 }]}
            accessibilityRole="button"
            accessibilityLabel="Refresh interpreter list"
            hitSlop={12}
          >
            <Feather name="refresh-cw" size={18} color={colors.textMuted} />
          </Pressable>
        )}
      </View>

      {/* Body */}
      {loading ? (
        // ── Loading ──────────────────────────────────────────────────────────
        <View
          style={styles.centred}
          accessible={true}
          accessibilityLiveRegion="polite"
          accessibilityLabel="Loading available interpreters"
        >
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textMuted }]}>
            Finding interpreters…
          </Text>
        </View>
      ) : error ? (
        // ── Error ─────────────────────────────────────────────────────────────
        <View
          style={styles.centred}
          accessible={true}
          accessibilityLiveRegion="assertive"
          accessibilityLabel={`Error loading interpreters: ${error}`}
        >
          <Feather name="wifi-off" size={40} color={colors.textMuted} />
          <Text style={[styles.errorText, { color: colors.text }]}>
            Could not load interpreters
          </Text>
          <Text style={[styles.errorDetail, { color: colors.textMuted }]}>{error}</Text>
          <Pressable
            onPress={() => void loadInterpreters()}
            style={[styles.retryBtn, { borderColor: colors.primary }]}
            accessibilityRole="button"
            accessibilityLabel="Retry loading interpreters"
          >
            <Text style={[styles.retryText, { color: colors.primary }]}>Retry</Text>
          </Pressable>
        </View>
      ) : interpreters.length === 0 ? (
        // ── Empty ─────────────────────────────────────────────────────────────
        <View
          style={styles.centred}
          accessible={true}
          accessibilityLiveRegion="polite"
          accessibilityLabel="No interpreters are available right now"
        >
          <Feather name="user-x" size={40} color={colors.textMuted} />
          <Text style={[styles.emptyText, { color: colors.text }]}>
            No interpreters are available right now.
          </Text>
          <Text style={[styles.emptyDetail, { color: colors.textMuted }]}>
            Please try again in a few minutes.
          </Text>
          <Pressable
            onPress={() => void loadInterpreters()}
            style={[styles.retryBtn, { borderColor: colors.primary }]}
            accessibilityRole="button"
            accessibilityLabel="Refresh interpreter list"
          >
            <Text style={[styles.retryText, { color: colors.primary }]}>Refresh</Text>
          </Pressable>
        </View>
      ) : (
        // ── List ──────────────────────────────────────────────────────────────
        <ScrollView
          contentContainerStyle={[styles.list, { paddingBottom: bottomPad }]}
          showsVerticalScrollIndicator={false}
        >
          <Text
            style={[styles.countLabel, { color: colors.textMuted }]}
            accessibilityLiveRegion="polite"
          >
            {interpreters.length} interpreter{interpreters.length !== 1 ? 's' : ''} available
          </Text>

          {interpreters.map((interp) => (
            <InterpreterCard
              key={interp.id}
              interpreter={interp}
              callingId={callingId}
              callingType={callingType}
              onCall={handleCall}
              colors={colors}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1 },

  // Header
  header: {
    flexDirection:  'row',
    alignItems:     'flex-end',
    paddingHorizontal: 16,
    paddingBottom:  14,
    borderBottomWidth: 1,
    gap: 10,
  },
  backBtn:      { padding: 4 },
  refreshBtn:   { padding: 4, marginLeft: 'auto' },
  headerTitle:  { flex: 1 },
  headerText:   { fontSize: 20, fontWeight: '800', letterSpacing: -0.4 },
  headerSub:    { fontSize: 12, marginTop: 2 },

  // States
  centred: {
    flex: 1,
    alignItems:     'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 12,
  },
  loadingText: { fontSize: 14, marginTop: 8 },
  errorText:   { fontSize: 16, fontWeight: '700', textAlign: 'center', marginTop: 8 },
  errorDetail: { fontSize: 13, textAlign: 'center' },
  emptyText:   { fontSize: 16, fontWeight: '700', textAlign: 'center', marginTop: 8 },
  emptyDetail: { fontSize: 13, textAlign: 'center' },
  retryBtn: {
    marginTop:     8,
    borderWidth:   1.5,
    borderRadius:  10,
    paddingHorizontal: 24,
    paddingVertical:   10,
  },
  retryText: { fontSize: 14, fontWeight: '700' },

  // List
  list:       { paddingHorizontal: 16, paddingTop: 12 },
  countLabel: { fontSize: 12, marginBottom: 12 },

  // Card
  card: {
    borderWidth:   1,
    borderRadius:  16,
    padding:       16,
    marginBottom:  12,
    gap:           14,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width:          48,
    height:         48,
    borderRadius:   24,
    alignItems:     'center',
    justifyContent: 'center',
    flexShrink:     0,
  },
  avatarText:  { fontSize: 18, fontWeight: '800' },
  cardInfo:    { flex: 1, gap: 4 },
  cardName:    { fontSize: 15, fontWeight: '700' },
  cardLocation: { fontSize: 12 },
  availabilityPill: {
    flexDirection:  'row',
    alignItems:     'center',
    alignSelf:      'flex-start',
    borderWidth:    1,
    borderRadius:   20,
    paddingHorizontal: 8,
    paddingVertical:   3,
    gap:            5,
    marginTop:      2,
  },
  availabilityDot:  { width: 6, height: 6, borderRadius: 3 },
  availabilityText: { fontSize: 11, fontWeight: '600' },

  // Call buttons
  cardButtons: { flexDirection: 'row', gap: 10 },
  callBtn: {
    flex:           1,
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius:   12,
    gap:            7,
  },
  audioBtn:    { backgroundColor: '#1D4ED8' },
  videoBtn:    { backgroundColor: '#059669' },
  callBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
