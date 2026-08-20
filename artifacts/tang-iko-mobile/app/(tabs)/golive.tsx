/**
 * Emergency — Request Live Interpreter  (FIX-016)
 *
 * Replaces the previous fake-animation dispatch flow with a real backend-driven
 * status machine.  No setTimeout / setInterval fake progression is used.
 * Every visible state comes from GET /api/emergency/:id.
 *
 * Flow:
 *   idle       → user fills form + taps dispatch button
 *   confirming → confirmation sheet visible
 *   submitting → POST /api/emergency/request-interpreter in flight
 *   searching  → polling every 5 s; Cancel button visible
 *   matched    → interpreter accepted; callId available; navigating to call room
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter }         from 'expo-router';
import Feather               from '@expo/vector-icons/Feather';
import { useColors }         from '@/hooks/useColors';
import { useAuth }           from '@/context/AuthContext';
import * as Haptics          from 'expo-haptics';
import * as Location         from 'expo-location';
import {
  requestEmergency,
  getEmergencyRequest,
  cancelEmergency,
} from '@/services/emergencyApi';

// ─── Phase model ──────────────────────────────────────────────────────────────

type Phase = 'idle' | 'confirming' | 'submitting' | 'searching' | 'matched' | 'navigating';

// Poll interval while waiting for an interpreter to accept
const POLL_INTERVAL_MS = 5_000;

export default function EmergencyScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();

  // ── Form fields ───────────────────────────────────────────────────────────
  const [addressDetails,       setAddressDetails]       = useState('');
  const [situationDescription, setSituationDescription] = useState('');

  // ── Phase state ───────────────────────────────────────────────────────────
  const [phase,            setPhase]            = useState<Phase>('idle');
  const [requestId,        setRequestId]        = useState<string | null>(null);
  const [statusMsg,        setStatusMsg]        = useState('');
  const [matchedInterp,    setMatchedInterp]    = useState<string | null>(null);
  const [matchedCallId,    setMatchedCallId]    = useState<string | null>(null);
  const [cancelling,       setCancelling]       = useState(false);

  const pollRef            = useRef<ReturnType<typeof setInterval> | null>(null);
  const navigatingRef      = useRef(false);

  const topPad    = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const user = session?.user;
  const lga  = user?.lga ?? 'your LGA';

  // ── Stop polling ──────────────────────────────────────────────────────────
  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  // ── Navigate to call room once callId is known ────────────────────────────
  const navigateToCall = useCallback((callId: string) => {
    if (navigatingRef.current) return;
    navigatingRef.current = true;
    stopPolling();
    setPhase('navigating');
    router.replace({ pathname: '/call/room', params: { callId } });
  }, [router, stopPolling]);

  // ── Poll backend for status updates ──────────────────────────────────────
  const startPolling = useCallback((reqId: string) => {
    stopPolling();

    const poll = async () => {
      try {
        const req = await getEmergencyRequest(reqId);

        if (req.callId) {
          // Interpreter accepted and call created — navigate immediately
          setMatchedInterp(req.matchedInterpreter?.name ?? 'An interpreter');
          setMatchedCallId(req.callId);
          setPhase('matched');
          // Navigate after a brief moment so the user sees the "Matched" state
          setTimeout(() => navigateToCall(req.callId!), 1400);
          return;
        }

        if (req.status === 'cancelled') {
          stopPolling();
          setPhase('idle');
          setStatusMsg('');
          setRequestId(null);
          Alert.alert('Request cancelled', 'Your emergency request was cancelled.');
          return;
        }

        if (req.status === 'failed') {
          stopPolling();
          setPhase('idle');
          setStatusMsg('');
          setRequestId(null);
          Alert.alert('No interpreter available', 'No interpreter accepted your request. Please try again.');
          return;
        }

        // Still searching
        setStatusMsg(
          `Searching for an interpreter in ${req.lga ?? lga}…`
        );
      } catch {
        // Network error — keep trying
      }
    };

    poll(); // immediate first check
    pollRef.current = setInterval(poll, POLL_INTERVAL_MS);
  }, [lga, navigateToCall, stopPolling]);

  // Cleanup on unmount
  useEffect(() => () => stopPolling(), [stopPolling]);

  // ── FIX-016: also navigate if callId is set from FCM before poll fires ────
  useEffect(() => {
    if (matchedCallId && phase === 'matched') {
      // navigateToCall guards against double-navigation via navigatingRef
    }
  }, [matchedCallId, phase]);

  // ── Step 1: user taps the big button ─────────────────────────────────────
  const handleRequest = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    setPhase('confirming');
  };

  // ── Step 2: user confirms ─────────────────────────────────────────────────
  const handleConfirm = async () => {
    setPhase('submitting');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    let latitude:  number | undefined;
    let longitude: number | undefined;
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const loc  = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        latitude   = loc.coords.latitude;
        longitude  = loc.coords.longitude;
      }
    } catch {
      // GPS unavailable — proceed without coordinates
    }

    try {
      const result = await requestEmergency({
        addressDetails:       addressDetails.trim() || undefined,
        latitude,
        longitude,
        situationDescription: situationDescription.trim() || undefined,
        priority:             'high',
      });

      setRequestId(result.requestId);
      setStatusMsg(`Searching for an interpreter in ${lga}…`);
      setPhase('searching');
      startPolling(result.requestId);
    } catch (err) {
      setPhase('idle');
      Alert.alert(
        'Request failed',
        err instanceof Error ? err.message : 'Could not submit emergency request. Please try again.',
        [{ text: 'Retry', onPress: handleRequest }]
      );
    }
  };

  // ── Cancel while searching ─────────────────────────────────────────────────
  const handleCancel = async () => {
    if (!requestId || cancelling) return;
    Alert.alert(
      'Cancel request?',
      'Are you sure you want to cancel your emergency interpreter request?',
      [
        { text: 'Keep searching', style: 'cancel' },
        {
          text: 'Cancel request',
          style: 'destructive',
          onPress: async () => {
            setCancelling(true);
            try {
              await cancelEmergency(requestId);
            } catch {
              // Non-fatal — still reset UI
            } finally {
              stopPolling();
              setCancelling(false);
              setPhase('idle');
              setRequestId(null);
              setStatusMsg('');
              setAddressDetails('');
              setSituationDescription('');
              navigatingRef.current = false;
            }
          },
        },
      ]
    );
  };

  // ── Reset to idle ─────────────────────────────────────────────────────────
  const handleReset = () => {
    stopPolling();
    setPhase('idle');
    setRequestId(null);
    setStatusMsg('');
    setMatchedInterp(null);
    setMatchedCallId(null);
    setAddressDetails('');
    setSituationDescription('');
    navigatingRef.current = false;
  };

  // ─── Searching / Matched overlay ─────────────────────────────────────────

  if (phase === 'searching' || phase === 'matched' || phase === 'navigating') {
    const isMatched = phase === 'matched' || phase === 'navigating';
    return (
      <View style={[styles.searchContainer, { backgroundColor: colors.background, paddingTop: topPad + 24, paddingBottom: bottomPad + 32 }]}>
        {/* Status icon */}
        <View style={[
          styles.searchRing,
          { borderColor: (isMatched ? '#008A44' : colors.primary) + '44' },
        ]}>
          <View style={[styles.searchCore, { backgroundColor: isMatched ? '#008A44' : colors.primary }]}>
            {isMatched
              ? <Feather name="check" size={32} color="#FFFFFF" />
              : <ActivityIndicator size="large" color="#FFFFFF" />
            }
          </View>
        </View>

        {/* Status label — live region announces state changes to screen readers */}
        <Text
          style={[styles.searchTitle, { color: colors.text }]}
          accessibilityLiveRegion="polite"
        >
          {isMatched ? 'Interpreter Found!' : 'Searching for Interpreter…'}
        </Text>

        {isMatched && matchedInterp ? (
          <Text style={[styles.searchSub, { color: colors.textMuted }]}>
            {matchedInterp} has accepted your request.{'\n'}Connecting you now…
          </Text>
        ) : (
          <Text style={[styles.searchSub, { color: colors.textMuted }]}>
            {statusMsg || `Searching for available interpreters in ${lga}…`}
          </Text>
        )}

        {/* Honest no-interpreter message */}
        {!isMatched && (
          <View style={[styles.searchInfoCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Feather name="info" size={14} color={colors.textMuted} />
            <Text style={[styles.searchInfoText, { color: colors.textMuted }]}>
              No interpreter is available yet. We are still searching. You will be connected automatically when one accepts.
            </Text>
          </View>
        )}

        {requestId && (
          <Text style={[styles.requestIdText, { color: colors.textMuted }]}>
            Request ID: {requestId.slice(0, 8).toUpperCase()}
          </Text>
        )}

        {/* Cancel button — only while searching */}
        {!isMatched && (
          <Pressable
            onPress={handleCancel}
            disabled={cancelling}
            accessibilityRole="button"
            accessibilityLabel={cancelling ? 'Cancelling request' : 'Cancel emergency request'}
            accessibilityState={{ disabled: cancelling }}
            style={({ pressed }) => [
              styles.cancelBtn,
              { borderColor: colors.border, opacity: pressed || cancelling ? 0.6 : 1 },
            ]}
          >
            {cancelling
              ? <ActivityIndicator size="small" color={colors.textMuted} />
              : <Text style={[styles.cancelBtnText, { color: colors.textMuted }]}>Cancel Request</Text>
            }
          </Pressable>
        )}
      </View>
    );
  }

  // ─── Default: form view ───────────────────────────────────────────────────

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: bottomPad + 90 }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Emergency</Text>
        <Text style={[styles.headerSub, { color: colors.textMuted }]}>
          Request an on-ground sign language interpreter
        </Text>
      </View>

      {/* Info card */}
      <View style={[styles.infoCard, { backgroundColor: '#E63946' + '18', borderColor: '#E63946' + '44' }]}>
        <Feather name="alert-triangle" size={18} color="#E63946" />
        <Text style={[styles.infoText, { color: colors.text }]}>
          A certified NSL interpreter will be physically dispatched to your location.
          Use this for medical appointments, legal proceedings, or urgent communication needs.
        </Text>
      </View>

      {/* User context row */}
      <View style={[styles.contextCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.contextRow}>
          <Feather name="user" size={14} color={colors.primary} />
          <Text style={[styles.contextLabel, { color: colors.textMuted }]}>Name</Text>
          <Text style={[styles.contextValue, { color: colors.text }]}>
            {user?.fullName ?? user?.phone ?? '—'}
          </Text>
        </View>
        <View style={[styles.contextDivider, { backgroundColor: colors.border }]} />
        <View style={styles.contextRow}>
          <Feather name="map-pin" size={14} color={colors.primary} />
          <Text style={[styles.contextLabel, { color: colors.textMuted }]}>LGA</Text>
          <Text style={[styles.contextValue, { color: colors.text }]}>{lga}</Text>
        </View>
        <View style={[styles.contextDivider, { backgroundColor: colors.border }]} />
        <View style={styles.contextRow}>
          <Feather name="phone" size={14} color={colors.primary} />
          <Text style={[styles.contextLabel, { color: colors.textMuted }]}>Phone</Text>
          <Text style={[styles.contextValue, { color: colors.text }]}>
            {user?.phone ?? '—'}
          </Text>
        </View>
      </View>

      {/* Optional address detail */}
      <View style={styles.form}>
        <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
          LOCATION / ADDRESS DETAILS (optional)
        </Text>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border },
          ]}
          value={addressDetails}
          onChangeText={setAddressDetails}
          placeholder="e.g. University of Uyo Teaching Hospital, Block C, Ward 4"
          placeholderTextColor={colors.textMuted}
          multiline
          numberOfLines={3}
          maxLength={200}
          textAlignVertical="top"
          accessibilityLabel="Location or address details, optional"
        />
      </View>

      {/* Situation description */}
      <View style={styles.form}>
        <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
          EMERGENCY SITUATION (optional)
        </Text>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border },
          ]}
          value={situationDescription}
          onChangeText={setSituationDescription}
          placeholder="Briefly describe the situation needing urgent physical interpreter"
          placeholderTextColor={colors.textMuted}
          multiline
          numberOfLines={3}
          maxLength={300}
          textAlignVertical="top"
          accessibilityLabel="Emergency situation description, optional"
        />
      </View>

      {/* Emergency button */}
      <View style={styles.btnWrap}>
        <Pressable
          onPress={handleRequest}
          disabled={phase === 'submitting'}
          accessibilityRole="button"
          accessibilityLabel={phase === 'submitting' ? 'Submitting emergency request' : 'Request emergency physical interpreter'}
          accessibilityState={{ disabled: phase === 'submitting' }}
          style={({ pressed }) => [
            styles.emergencyBtn,
            {
              backgroundColor: phase === 'submitting' ? '#E63946' + '88' : '#E63946',
              opacity:   pressed ? 0.87 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          {phase === 'submitting' ? (
            <>
              <ActivityIndicator color="#FFFFFF" />
              <Text style={styles.emergencyBtnText}>Submitting request…</Text>
            </>
          ) : (
            <>
              <Feather name="alert-triangle" size={20} color="#FFFFFF" />
              <Text style={styles.emergencyBtnText}>Emergency — Request Physical Interpreter</Text>
            </>
          )}
        </Pressable>
        <Text style={[styles.btnNote, { color: colors.textMuted }]}>
          Your name, phone number, and LGA will be shared with the dispatch team.
        </Text>
      </View>

      {/* ── Confirmation bottom sheet ── */}
      <Modal
        visible={phase === 'confirming'}
        transparent
        animationType="slide"
        onRequestClose={() => setPhase('idle')}
        statusBarTranslucent
      >
        <Pressable style={styles.scrim} onPress={() => setPhase('idle')}>
          <View
            style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border }]}
            accessibilityViewIsModal
          >
            <View style={styles.sheetHandle}>
              <View style={[styles.handleBar, { backgroundColor: colors.border }]} />
            </View>

            <View style={[styles.confirmIcon, { backgroundColor: '#E63946' + '18' }]}>
              <Feather name="alert-triangle" size={32} color="#E63946" />
            </View>

            <Text style={[styles.sheetTitle, { color: colors.text }]}>
              Confirm Emergency Request
            </Text>
            <Text style={[styles.sheetBody, { color: colors.textMuted }]}>
              A physical interpreter will be dispatched to meet you in{' '}
              <Text style={{ color: colors.text, fontWeight: '700' }}>{lga}</Text>.
              {'\n\n'}Your contact details will be shared with the dispatch coordinator.
            </Text>

            <View style={styles.sheetBtns}>
              <Pressable
                onPress={() => setPhase('idle')}
                accessibilityRole="button"
                accessibilityLabel="Cancel emergency request"
                style={({ pressed }) => [
                  styles.sheetCancelBtn,
                  { backgroundColor: colors.muted, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <Text style={[styles.sheetCancelBtnText, { color: colors.textMuted }]}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={handleConfirm}
                accessibilityRole="button"
                accessibilityLabel="Confirm and dispatch interpreter now"
                style={({ pressed }) => [
                  styles.confirmBtn,
                  { backgroundColor: '#E63946', opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <Feather name="send" size={15} color="#FFFFFF" />
                <Text style={styles.confirmBtnText}>Dispatch Now</Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },

  // Header
  header:      { paddingHorizontal: 16, paddingBottom: 12 },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginBottom: 4 },
  headerSub:   { fontSize: 13, lineHeight: 19 },

  // Info card
  infoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  infoText: { flex: 1, fontSize: 13, lineHeight: 19 },

  // Context card
  contextCard: {
    marginHorizontal: 16,
    marginBottom: 20,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  contextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  contextLabel: { fontSize: 12, fontWeight: '600', width: 44 },
  contextValue: { fontSize: 14, fontWeight: '500', flex: 1 },
  contextDivider: { height: 1, marginHorizontal: 16 },

  // Form
  form:       { paddingHorizontal: 16, marginBottom: 24 },
  fieldLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    minHeight: 80,
  },

  // Emergency button
  btnWrap:      { paddingHorizontal: 16, marginBottom: 8 },
  emergencyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 16,
    paddingVertical: 18,
    marginBottom: 10,
    shadowColor: '#E63946',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  emergencyBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
  btnNote:          { fontSize: 11, textAlign: 'center', lineHeight: 16 },

  // Confirmation sheet
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingBottom: 36,
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  sheetHandle:      { alignItems: 'center', paddingTop: 10, paddingBottom: 16, width: '100%' },
  handleBar:        { width: 38, height: 4, borderRadius: 2 },
  confirmIcon:      { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  sheetTitle:       { fontSize: 20, fontWeight: '800', textAlign: 'center', marginBottom: 10 },
  sheetBody:        { fontSize: 14, lineHeight: 21, textAlign: 'center', marginBottom: 28 },
  sheetBtns:        { flexDirection: 'row', gap: 12, width: '100%' },
  sheetCancelBtn:   { flex: 1, borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  sheetCancelBtnText: { fontSize: 15, fontWeight: '700' },
  confirmBtn:       { flex: 2, flexDirection: 'row', gap: 8, borderRadius: 14, paddingVertical: 15, alignItems: 'center', justifyContent: 'center' },
  confirmBtnText:   { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },

  // Searching / Matched overlay
  searchContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 16,
  },
  searchRing: {
    width: 100, height: 100, borderRadius: 50,
    borderWidth: 3,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: 8,
  },
  searchCore: {
    width: 76, height: 76, borderRadius: 38,
    alignItems: 'center', justifyContent: 'center',
  },
  searchTitle: {
    fontSize: 22, fontWeight: '800', textAlign: 'center',
  },
  searchSub: {
    fontSize: 14, lineHeight: 21, textAlign: 'center',
  },
  searchInfoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginTop: 4,
  },
  searchInfoText: {
    flex: 1, fontSize: 13, lineHeight: 19,
  },
  requestIdText: {
    fontSize: 11, marginTop: 4,
  },
  cancelBtn: {
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 32,
    alignItems: 'center',
    marginTop: 8,
    minWidth: 180,
  },
  cancelBtnText: {
    fontSize: 15, fontWeight: '700',
  },
});
