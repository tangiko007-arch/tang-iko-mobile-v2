/**
 * app/incoming-call.tsx
 *
 * Incoming call screen — shown when a real FCM push notification arrives.
 *
 * Route params:
 *   callId  — the PostgreSQL calls.id UUID
 *
 * Flow:
 *   1. Fetch call detail from GET /api/calls/:callId (stale-call guard)
 *   2. POST /api/calls/:callId/ringing  (update DB status)
 *   3. Poll every 3 s for cancellation while screen is visible
 *   4. Accept → POST /api/calls/:callId/accept → navigate /call/room
 *   5. Decline → POST /api/calls/:callId/decline → dismiss
 *
 * Deduplication: a ref prevents double-accept on rapid taps.
 * Stale calls (cancelled / declined / completed / failed) are rejected silently.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { useAuth } from '@/context/AuthContext';
import { getCall, markRinging, acceptCall, declineCall, leaveCall } from '@/services/callApi';
import type { CallRecord } from '@/services/callApi';
import { dismissCallNotification } from '@/services/notificationService';
import {
  prepareCallMedia,
  releasePrewarmedCallMedia,
  transferPrewarmedCallMediaToRoom,
} from '@/services/prewarmedCallMedia';
import { recordDiagnosticCheckpoint } from '@/services/diagnosticLogger';
import { useRingtone } from '@/hooks/useRingtone';

// ─── Stale-status guard ───────────────────────────────────────────────────────

const TERMINAL_STATUSES = new Set(['cancelled', 'declined', 'completed', 'failed']);

// ─── Vibration pattern (Android) ─────────────────────────────────────────────
// [wait, vibrate, pause, vibrate, ...] in ms — repeats while ringing
const RING_PATTERN = [0, 600, 400, 600, 800];

export default function IncomingCallScreen() {
  const { callId }      = useLocalSearchParams<{ callId: string }>();
  const router          = useRouter();
  const { session }     = useAuth();
  const insets          = useSafeAreaInsets();

  // ── State ──────────────────────────────────────────────────────────────────
  const [loading,   setLoading]   = useState(true);
  const [call,      setCall]      = useState<CallRecord | null>(null);
  const [actioning, setActioning] = useState(false);   // Accept / Decline in flight

  // Prevent double-accept / double-action
  const actionedRef  = useRef(false);
  // Track current callId to ignore stale notifications
  const callIdRef    = useRef(callId);
  const pollRef      = useRef<ReturnType<typeof setInterval> | null>(null);
  const screenActiveRef = useRef(true);
  const mediaTransferredRef = useRef(false);

  // ── In-app ringtone (plays while screen is visible) ───────────────────────
  const { play: playRingtone, stop: stopRingtone } = useRingtone();

  // ── Pulse animation for avatar ring ──────────────────────────────────────
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.12, duration: 700, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1,    duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  useEffect(() => {
    screenActiveRef.current = true;
    mediaTransferredRef.current = false;
    void recordDiagnosticCheckpoint('SCREEN_MOUNT', {
      screen: 'incoming-call',
      callId: callId ?? undefined,
    });
    return () => {
      screenActiveRef.current = false;
      if (!mediaTransferredRef.current) {
        releasePrewarmedCallMedia(callId);
      }
    };
  }, [callId]);

  // ── Dismiss helper ────────────────────────────────────────────────────────
  // FIX-015: also dismiss any system notification for this callId so stale
  // "Incoming call" banners don't linger in the notification shade.
  const dismiss = useCallback(() => {
    Vibration.cancel();
    void stopRingtone();
    if (pollRef.current) clearInterval(pollRef.current);
    if (callId) dismissCallNotification(callId).catch(() => {});
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  }, [callId, router]);

  // ── Load call + start ringing ─────────────────────────────────────────────
  useEffect(() => {
    if (!callId) { dismiss(); return; }
    callIdRef.current = callId;

    let cancelled = false;

    (async () => {
      try {
        const data = await getCall(callId);

        if (cancelled) return;

        // Stale-call guard
        if (TERMINAL_STATUSES.has(data.status)) {
          dismiss();
          return;
        }

        // Make sure the recipient isn't the caller
        if (data.createdBy === session?.user.id) {
          dismiss();
          return;
        }

        setCall(data);
        setLoading(false);

        // Record ringing state (non-fatal if it fails)
        markRinging(callId).catch(() => {});

        // Start ringtone and vibration
        void playRingtone();
        if (Platform.OS === 'android') {
          Vibration.vibrate(RING_PATTERN, true);
        }

        // Poll for cancellation every 3 s
        pollRef.current = setInterval(async () => {
          if (actionedRef.current) { clearInterval(pollRef.current!); return; }
          try {
            const fresh = await getCall(callId);
            if (TERMINAL_STATUSES.has(fresh.status)) {
              clearInterval(pollRef.current!);
              dismiss();
            } else {
              // Refresh server activity while the incoming screen remains
              // visible so a user who takes longer to answer is not swept.
              void markRinging(callId).catch(() => {});
            }
          } catch {
            // Network error during poll — keep trying
          }
        }, 3000);
      } catch {
        if (!cancelled) dismiss();
      }
    })();

    return () => {
      cancelled = true;
      Vibration.cancel();
      void stopRingtone();
      if (pollRef.current) clearInterval(pollRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId]);

  // ── Accept ────────────────────────────────────────────────────────────────
  const handleAccept = useCallback(async () => {
    if (actionedRef.current || !callId) return;
    actionedRef.current = true;
    setActioning(true);
    Vibration.cancel();
    void stopRingtone();
    if (pollRef.current) clearInterval(pollRef.current);
    const requestedType = call?.callType ?? 'audio';
    try {
      await recordDiagnosticCheckpoint('CALL_ACCEPT_START', {
        screen: 'incoming-call',
        callId,
        callType: requestedType,
      });
      void prepareCallMedia(requestedType, callId).catch((mediaError) => {
        console.warn('[IncomingCall] media preparation failed:', mediaError);
      });

      const acceptedCall = await acceptCall(callId);
      if (!screenActiveRef.current) {
        await leaveCall(acceptedCall.id).catch((leaveError) => {
          console.warn('[IncomingCall] Could not leave abandoned accepted call:', leaveError);
        });
        return;
      }
      transferPrewarmedCallMediaToRoom(acceptedCall.id);
      mediaTransferredRef.current = true;
      router.replace({
        pathname: '/call/room',
        params: { callId: acceptedCall.id, callType: acceptedCall.callType },
      });
    } catch (err: unknown) {
      if (!screenActiveRef.current) return;
        if (mediaTransferredRef.current) {
          await leaveCall(callId).catch((leaveError) => {
            console.warn('[IncomingCall] Could not leave after room handoff failure:', leaveError);
          });
          mediaTransferredRef.current = false;
        }
        releasePrewarmedCallMedia(callId, { force: true });
      // FIX-015 (Part 10): /accept returns 409 when the call is already in a
      // terminal state (cancelled, declined, completed, failed).  In that case
      // we show "Call no longer available" and silently dismiss — do NOT
      // re-enable the button and let the user retry a dead call.
      const msg = err instanceof Error ? err.message : '';
      const isStale =
        msg.includes('current state') ||      // backend 409 text
        msg.includes('HTTP 409');              // fallback pattern
      if (isStale) {
        dismissCallNotification(callId).catch(() => {});
        Alert.alert(
          'Call no longer available',
          'This call has already ended.',
          [{ text: 'OK', onPress: dismiss }]
        );
        return;
      }
      actionedRef.current = false;
      setActioning(false);
      Alert.alert('Could not accept', msg || 'Failed to accept call. Please try again.');
    } finally {
      // Once ownership transfers, only CallRoom may release these tracks.
      // Every other completion path must free camera/microphone capture here.
      if (!mediaTransferredRef.current) {
        releasePrewarmedCallMedia(callId, { force: true });
      }
    }
  }, [callId, call?.callType, dismiss, router]);

  // ── Decline ───────────────────────────────────────────────────────────────
  const handleDecline = useCallback(async () => {
    if (actionedRef.current || !callId) return;
    actionedRef.current = true;
    setActioning(true);
    Vibration.cancel();
    void stopRingtone();
    if (pollRef.current) clearInterval(pollRef.current);

    try {
      await declineCall(callId);
    } catch {
      // Non-fatal — still dismiss
    } finally {
      releasePrewarmedCallMedia(callId);
      dismiss();
    }
  }, [callId, dismiss]);

  // ─── Derived display values ───────────────────────────────────────────────
  const caller = call
    ? call.participants.find((p) => p.userId === call.createdBy)
    : null;
  const callerName = caller?.fullName ?? caller?.phone ?? 'Unknown caller';
  const callTypeLabel = call?.callType === 'video' ? 'Video Call' : 'Audio Call';
  const callIcon = call?.callType === 'video' ? 'video' : 'phone';
  const initial = callerName.charAt(0).toUpperCase();

  // ─── Render ───────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#008A44" />
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 32 }]}>
      {/* Header label */}
      <Text style={styles.incomingLabel}>{callTypeLabel}</Text>

      {/* Pulsing avatar */}
      <Animated.View style={[styles.avatarRing, { transform: [{ scale: pulseAnim }] }]}>
        <View style={styles.avatar}>
          <Text style={styles.avatarInitial}>{initial}</Text>
        </View>
      </Animated.View>

      {/* Caller name */}
      <Text style={styles.callerName}>{callerName}</Text>
      <Text style={styles.callTypeLabel}>
        <Feather name={callIcon as 'video' | 'phone'} size={14} color="#94A3B8" />{' '}
        Incoming {call?.callType} call
      </Text>

      {/* Action buttons */}
      <View style={styles.actions}>
        {/* Decline */}
        <View style={styles.actionItem}>
          <Pressable
            style={[styles.actionBtn, styles.declineBtn, actioning && styles.btnDisabled]}
            onPress={handleDecline}
            disabled={actioning}
            accessible
            accessibilityLabel="Decline call"
            accessibilityRole="button"
          >
            {actioning
              ? <ActivityIndicator size="small" color="#fff" />
              : <Feather name="phone-off" size={32} color="#fff" />
            }
          </Pressable>
          <Text style={styles.actionLabel}>Decline</Text>
        </View>

        {/* Accept */}
        <View style={styles.actionItem}>
          <Pressable
            style={[styles.actionBtn, styles.acceptBtn, actioning && styles.btnDisabled]}
            onPress={handleAccept}
            disabled={actioning}
            accessible
            accessibilityLabel="Accept call"
            accessibilityRole="button"
          >
            {actioning
              ? <ActivityIndicator size="small" color="#fff" />
              : <Feather name={callIcon as 'video' | 'phone'} size={32} color="#fff" />
            }
          </Pressable>
          <Text style={styles.actionLabel}>Accept</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 32,
  },
  incomingLabel: {
    color: '#94A3B8',
    fontSize: 15,
    fontWeight: '500',
    letterSpacing: 0.5,
  },
  avatarRing: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: 'rgba(0, 138, 68, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: '#008A44',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    color: '#fff',
    fontSize: 46,
    fontWeight: '700',
  },
  callerName: {
    color: '#F1F5F9',
    fontSize: 28,
    fontWeight: '700',
    textAlign: 'center',
  },
  callTypeLabel: {
    color: '#94A3B8',
    fontSize: 15,
    marginTop: -8,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    paddingHorizontal: 16,
  },
  actionItem: {
    alignItems: 'center',
    gap: 12,
  },
  actionBtn: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  declineBtn: {
    backgroundColor: '#EF4444',
  },
  acceptBtn: {
    backgroundColor: '#008A44',
  },
  btnDisabled: {
    opacity: 0.5,
  },
  actionLabel: {
    color: '#CBD5E1',
    fontSize: 14,
    fontWeight: '500',
  },
});
