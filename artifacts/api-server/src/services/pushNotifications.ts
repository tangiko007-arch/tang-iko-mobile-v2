/**
 * services/pushNotifications.ts
 *
 * Firebase Admin FCM integration for Tang Ikô call notifications.
 *
 * Initialised lazily from FIREBASE_SERVICE_ACCOUNT (a JSON string of the
 * Firebase service account key file).  When the variable is absent the module
 * degrades gracefully — call creation still succeeds and a single warning is
 * logged; no crash occurs.
 *
 * Two FCM data-only message types are defined:
 *
 *   incoming_call   — sent to every invited participant after call creation
 *   call_cancelled  — sent to still-ringing participants when caller cancels
 *
 * Security: no LiveKit credentials, no JWT tokens, and no database
 * credentials are ever included in the FCM payload.  The only authoritative
 * source of call details for the recipient is GET /api/calls/:callId.
 */

import { initializeApp, cert } from 'firebase-admin/app';
import { getMessaging as adminGetMessaging } from 'firebase-admin/messaging';
import type { App }            from 'firebase-admin/app';
import type { Messaging }      from 'firebase-admin/messaging';
import type { ServiceAccount } from 'firebase-admin/app';
import { pool } from '@workspace/db';

// ─── Lazy initialisation ──────────────────────────────────────────────────────

let _app: App | null = null;
let _initAttempted   = false;

function getMessaging(): Messaging | null {
  if (_initAttempted) return _app ? adminGetMessaging(_app) : null;
  _initAttempted = true;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    console.warn('[push] FIREBASE_SERVICE_ACCOUNT not set — FCM notifications disabled');
    return null;
  }

  try {
    const serviceAccount = JSON.parse(raw) as ServiceAccount;
    _app = initializeApp({ credential: cert(serviceAccount) });
    console.info('[push] Firebase Admin SDK initialised');
    return adminGetMessaging(_app);
  } catch (err) {
    console.error('[push] Firebase Admin init failed — FCM disabled:', err);
    return null;
  }
}

// ─── Token cleanup ────────────────────────────────────────────────────────────

function isDeadTokenError(code: string | undefined): boolean {
  return (
    code === 'messaging/registration-token-not-registered' ||
    code === 'messaging/invalid-registration-token'
  );
}

async function markTokenInvalid(token: string): Promise<void> {
  try {
    await pool.query(
      `UPDATE devices SET invalid = true WHERE push_token = $1`,
      [token]
    );
  } catch (err) {
    console.error('[push] markTokenInvalid failed:', err);
  }
}

// ─── Device token lookup ──────────────────────────────────────────────────────

/**
 * Return all valid push tokens for the given user IDs.
 * Used by call routes to build the recipient token list.
 */
export async function getDeviceTokensForUsers(userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const { rows } = await pool.query<{ push_token: string }>(
    `SELECT push_token FROM devices
     WHERE user_id = ANY($1::uuid[]) AND invalid = false`,
    [userIds]
  );
  return rows.map((r) => r.push_token);
}

// ─── Incoming call notification ───────────────────────────────────────────────

export interface IncomingCallPayload {
  deviceTokens:  string[];
  callId:        string;
  callType:      'audio' | 'video';
  callerUserId:  string;
  callerName:    string;
}

/**
 * Send a high-priority FCM data message to each device token.
 * Dead tokens are immediately marked invalid in the database.
 * Failures are logged but never thrown — the call record is already committed.
 */
export async function sendIncomingCallNotification(
  payload: IncomingCallPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;

  try {
    const result = await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        // Data-only — mobile constructs all UI from the callId
        data: {
          type:         'incoming_call',
          callId:       payload.callId,
          callType:     payload.callType,
          callerUserId: payload.callerUserId,
          callerName:   payload.callerName,
        },
        android: {
          priority: 'high' as const,
          notification: {
            channelId: 'incoming_calls',
            title:     payload.callerName,
            body:      `Incoming ${payload.callType} call`,
            priority:  'max' as const,
          },
        },
      }))
    );

    for (let i = 0; i < result.responses.length; i++) {
      const r = result.responses[i];
      if (!r.success && isDeadTokenError(r.error?.code)) {
        await markTokenInvalid(payload.deviceTokens[i]);
      }
    }

    if (result.failureCount > 0) {
      console.warn(
        `[push] sendIncomingCallNotification: ${result.failureCount}/${payload.deviceTokens.length} failed`
      );
    }
  } catch (err) {
    console.error('[push] sendIncomingCallNotification error (non-fatal):', err);
  }
}

// ─── Emergency request notification (to eligible interpreters) ───────────────

export interface EmergencyRequestPayload {
  deviceTokens:        string[];
  emergencyRequestId:  string;
  requesterName:       string;
  priority:            string;
  lga:                 string;
  situationPreview:    string;
}

export async function sendEmergencyRequestNotification(
  payload: EmergencyRequestPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    const result = await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: {
          type:               'emergency_request',
          emergencyRequestId: payload.emergencyRequestId,
          requesterName:      payload.requesterName,
          priority:           payload.priority,
          lga:                payload.lga,
          situationPreview:   payload.situationPreview.slice(0, 120),
        },
        android: {
          priority: 'high' as const,
          notification: {
            channelId: 'incoming_calls',
            title:     `Emergency Request — ${payload.lga}`,
            body:      payload.situationPreview
              ? payload.situationPreview.slice(0, 80)
              : `New ${payload.priority} priority request from ${payload.requesterName}`,
            priority: 'max' as const,
          },
        },
      }))
    );
    for (let i = 0; i < result.responses.length; i++) {
      const r = result.responses[i];
      if (!r.success && isDeadTokenError(r.error?.code)) {
        await markTokenInvalid(payload.deviceTokens[i]);
      }
    }
    if (result.failureCount > 0) {
      console.warn(`[push] sendEmergencyRequestNotification: ${result.failureCount}/${payload.deviceTokens.length} failed`);
    }
  } catch (err) {
    console.error('[push] sendEmergencyRequestNotification error (non-fatal):', err);
  }
}

// ─── Emergency matched notification (to requester) ───────────────────────────

export interface EmergencyMatchedPayload {
  deviceTokens:        string[];
  emergencyRequestId:  string;
  callId:              string;
  interpreterName:     string;
}

export async function sendEmergencyMatchedNotification(
  payload: EmergencyMatchedPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: {
          type:               'emergency_matched',
          emergencyRequestId: payload.emergencyRequestId,
          callId:             payload.callId,
          interpreterName:    payload.interpreterName,
        },
        android: { priority: 'high' as const },
      }))
    );
  } catch (err) {
    console.error('[push] sendEmergencyMatchedNotification error (non-fatal):', err);
  }
}

// ─── Emergency taken notification (to other interpreters) ────────────────────

export interface EmergencyTakenPayload {
  deviceTokens:        string[];
  emergencyRequestId:  string;
}

export async function sendEmergencyTakenNotification(
  payload: EmergencyTakenPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: { type: 'emergency_taken', emergencyRequestId: payload.emergencyRequestId },
        android: { priority: 'high' as const },
      }))
    );
  } catch (err) {
    console.error('[push] sendEmergencyTakenNotification error (non-fatal):', err);
  }
}

// ─── Emergency cancelled notification (requester cancelled) ──────────────────

export interface EmergencyCancelledPayload {
  deviceTokens:        string[];
  emergencyRequestId:  string;
}

export async function sendEmergencyCancelledNotification(
  payload: EmergencyCancelledPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: { type: 'emergency_cancelled', emergencyRequestId: payload.emergencyRequestId },
        android: { priority: 'high' as const },
      }))
    );
  } catch (err) {
    console.error('[push] sendEmergencyCancelledNotification error (non-fatal):', err);
  }
}

// ─── Call cancelled notification ──────────────────────────────────────────────

export interface CallCancelledPayload {
  deviceTokens: string[];
  callId:       string;
}

/**
 * Send a high-priority FCM data message telling still-ringing devices the
 * caller cancelled.  Mobile dismisses the incoming-call UI on receipt.
 */
export async function sendCallCancelledNotification(
  payload: CallCancelledPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;

  try {
    await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: { type: 'call_cancelled', callId: payload.callId },
        android: { priority: 'high' as const },
      }))
    );
  } catch (err) {
    console.error('[push] sendCallCancelledNotification error (non-fatal):', err);
  }
}

// ─── Booking request notification (to interpreter) ────────────────────────────

export interface BookingRequestPayload {
  deviceTokens: string[];
  bookingId:    string;
}

/**
 * Notify the assigned interpreter that they have a new booking request.
 * Non-fatal — the booking is already committed in the DB before this fires.
 */
export async function sendBookingRequestNotification(
  payload: BookingRequestPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    const result = await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: { type: 'booking_request', bookingId: payload.bookingId },
        android: {
          priority: 'high' as const,
          notification: {
            channelId: 'incoming_calls',
            title:     'New Booking Request',
            body:      'You have a new interpreter booking request.',
            priority:  'max' as const,
          },
        },
      }))
    );
    for (let i = 0; i < result.responses.length; i++) {
      const r = result.responses[i];
      if (!r.success && isDeadTokenError(r.error?.code)) {
        await markTokenInvalid(payload.deviceTokens[i]);
      }
    }
    if (result.failureCount > 0) {
      console.warn(
        `[push] sendBookingRequestNotification: ${result.failureCount}/${payload.deviceTokens.length} failed`
      );
    }
  } catch (err) {
    console.error('[push] sendBookingRequestNotification error (non-fatal):', err);
  }
}

// ─── Booking accepted notification (to requester) ─────────────────────────────

export interface BookingAcceptedPayload {
  deviceTokens: string[];
  bookingId:    string;
}

/**
 * Notify the booking requester that their interpreter accepted.
 * Non-fatal — accept transaction is already committed before this fires.
 */
export async function sendBookingAcceptedNotification(
  payload: BookingAcceptedPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    const result = await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: { type: 'booking_accepted', bookingId: payload.bookingId },
        android: {
          priority: 'high' as const,
          notification: {
            title: 'Booking Confirmed',
            body:  'Your interpreter has accepted your booking.',
          },
        },
      }))
    );
    for (let i = 0; i < result.responses.length; i++) {
      const r = result.responses[i];
      if (!r.success && isDeadTokenError(r.error?.code)) {
        await markTokenInvalid(payload.deviceTokens[i]);
      }
    }
    if (result.failureCount > 0) {
      console.warn(
        `[push] sendBookingAcceptedNotification: ${result.failureCount}/${payload.deviceTokens.length} failed`
      );
    }
  } catch (err) {
    console.error('[push] sendBookingAcceptedNotification error (non-fatal):', err);
  }
}

// ─── Booking rejected notification (to requester) ─────────────────────────────

export interface BookingRejectedPayload {
  deviceTokens: string[];
  bookingId:    string;
}

/**
 * Notify the booking requester that the interpreter could not accept.
 * Non-fatal — reject transaction is already committed before this fires.
 */
export async function sendBookingRejectedNotification(
  payload: BookingRejectedPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    const result = await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: { type: 'booking_rejected', bookingId: payload.bookingId },
        android: {
          priority: 'high' as const,
          notification: {
            title: 'Booking Update',
            body:  'The interpreter could not accept this booking.',
          },
        },
      }))
    );
    for (let i = 0; i < result.responses.length; i++) {
      const r = result.responses[i];
      if (!r.success && isDeadTokenError(r.error?.code)) {
        await markTokenInvalid(payload.deviceTokens[i]);
      }
    }
    if (result.failureCount > 0) {
      console.warn(
        `[push] sendBookingRejectedNotification: ${result.failureCount}/${payload.deviceTokens.length} failed`
      );
    }
  } catch (err) {
    console.error('[push] sendBookingRejectedNotification error (non-fatal):', err);
  }
}

// ─── Booking cancelled notification (to interpreter) ─────────────────────────

export interface BookingCancelledPayload {
  deviceTokens: string[];
  bookingId:    string;
}

/**
 * Notify the assigned interpreter that the requester cancelled their booking.
 * Non-fatal — cancel transaction is already committed before this fires.
 */
export async function sendBookingCancelledNotification(
  payload: BookingCancelledPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    const result = await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: { type: 'booking_cancelled', bookingId: payload.bookingId },
        android: {
          priority: 'high' as const,
          notification: {
            title: 'Booking Cancelled',
            body:  'A booking on your schedule has been cancelled.',
          },
        },
      }))
    );
    for (let i = 0; i < result.responses.length; i++) {
      const r = result.responses[i];
      if (!r.success && isDeadTokenError(r.error?.code)) {
        await markTokenInvalid(payload.deviceTokens[i]);
      }
    }
    if (result.failureCount > 0) {
      console.warn(
        `[push] sendBookingCancelledNotification: ${result.failureCount}/${payload.deviceTokens.length} failed`
      );
    }
  } catch (err) {
    console.error('[push] sendBookingCancelledNotification error (non-fatal):', err);
  }
}

// ─── Booking rescheduled notification (to interpreter) ───────────────────────

export interface BookingRescheduledPayload {
  deviceTokens: string[];
  bookingId:    string;
}

/**
 * Notify the assigned interpreter that a booking has been rescheduled.
 * If the booking was accepted, it has reverted to pending — the interpreter
 * must review and accept the new time.
 * Non-fatal — reschedule transaction is already committed before this fires.
 */
export async function sendBookingRescheduledNotification(
  payload: BookingRescheduledPayload
): Promise<void> {
  const messaging = getMessaging();
  if (!messaging || payload.deviceTokens.length === 0) return;
  try {
    const result = await messaging.sendEach(
      payload.deviceTokens.map((token) => ({
        token,
        data: { type: 'booking_rescheduled', bookingId: payload.bookingId },
        android: {
          priority: 'high' as const,
          notification: {
            title: 'Booking Rescheduled',
            body:  'A booking request has a new date or time.',
          },
        },
      }))
    );
    for (let i = 0; i < result.responses.length; i++) {
      const r = result.responses[i];
      if (!r.success && isDeadTokenError(r.error?.code)) {
        await markTokenInvalid(payload.deviceTokens[i]);
      }
    }
    if (result.failureCount > 0) {
      console.warn(
        `[push] sendBookingRescheduledNotification: ${result.failureCount}/${payload.deviceTokens.length} failed`
      );
    }
  } catch (err) {
    console.error('[push] sendBookingRescheduledNotification error (non-fatal):', err);
  }
}
