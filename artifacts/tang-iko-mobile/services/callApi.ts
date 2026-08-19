/**
 * callApi.ts
 *
 * Mobile API service for the Tang Ikô call lifecycle.
 *
 * All authenticated requests route through authedFetch (FIX-006) so that
 * token refresh and sign-out on 401 happen transparently.
 *
 * Functions mirror the backend endpoints 1-to-1:
 *   createCall        → POST   /api/calls
 *   forceCleanupCalls → POST   /api/calls/force-cleanup
 *   getCall           → GET    /api/calls/:id
 *   markRinging       → POST   /api/calls/:id/ringing
 *   heartbeatCall     → POST   /api/calls/:id/heartbeat
 *   acceptCall        → POST   /api/calls/:id/accept
 *   declineCall       → POST   /api/calls/:id/decline
 *   cancelCall        → POST   /api/calls/:id/cancel
 *   endCall           → POST   /api/calls/:id/end
 *   leaveCall         → POST   /api/calls/:id/leave
 *   addParticipant    → POST   /api/calls/:id/participants
 *   removeParticipant → DELETE /api/calls/:id/participants/:userId
 *   getCallHistory    → GET    /api/calls/history
 */

import { authedFetch, BASE_URL } from '@/services/apiClient';

// ─── Domain types ─────────────────────────────────────────────────────────────

export type CallType   = 'audio' | 'video';

export type CallStatus =
  | 'calling'
  | 'ringing'
  | 'connected'
  | 'completed'
  | 'missed'
  | 'declined'
  | 'cancelled'
  | 'failed';

export type ParticipantStatus =
  | 'invited'
  | 'ringing'
  | 'accepted'
  | 'declined'
  | 'joined'
  | 'left'
  | 'removed';

export interface CallParticipant {
  userId:            string;
  fullName:          string | null;
  phone:             string;
  participantStatus: ParticipantStatus;
  invitedAt:         string;
  joinedAt:          string | null;
  leftAt:            string | null;
}

export interface CallRecord {
  id:           string;
  callType:     CallType;
  status:       CallStatus;
  createdBy:    string;
  createdAt:    string;
  ringingAt:    string | null;
  connectedAt:  string | null;
  endedAt:      string | null;
  endedBy:      string | null;
  participants: CallParticipant[];
}

export interface CallHistoryItem {
  callId:          string;
  callType:        CallType;
  status:          CallStatus;
  effectiveStatus: CallStatus | 'missed';
  direction:       'incoming' | 'outgoing';
  myStatus:        ParticipantStatus;
  createdAt:       string;
  connectedAt:     string | null;
  endedAt:         string | null;
  durationSeconds: number | null;
  hasTranscript:   boolean;
  participants:    CallParticipant[];
}

// ─── Structured 409 error ─────────────────────────────────────────────────────
//
// Thrown by createCall() when the backend returns CALL_ALREADY_ACTIVE.
// Carries the blocking callId and its current status so the caller can offer
// "Return to Call" / "Cancel Previous Call" instead of a dead-end OK alert.

export class CallActiveError extends Error {
  public readonly callId: string;
  public readonly callStatus: string;
  constructor(callId: string, callStatus: string) {
    super('CALL_ALREADY_ACTIVE');
    this.name      = 'CallActiveError';
    this.callId    = callId;
    this.callStatus = callStatus;
  }
}

// ─── Internal helper ──────────────────────────────────────────────────────────

async function throwOnError(res: Response, context: string): Promise<void> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `${context} failed (HTTP ${res.status})`);
  }
}

// ─── Call lifecycle functions ─────────────────────────────────────────────────

/**
 * Create a new call.
 * @param callType   'audio' or 'video'
 * @param participantIds  Array of user IDs to invite (min 1, excludes caller)
 */
export async function createCall(
  callType: CallType,
  participantIds: string[]
): Promise<CallRecord> {
  const res = await authedFetch(`${BASE_URL}/calls`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ callType, participantIds }),
  });

  // Phase 5/6: structured 409 — surface blocking call so the UI can offer
  // "Return to Call" or "Cancel Previous Call" instead of a generic message.
  if (res.status === 409) {
    const body = await res.json().catch(() => ({})) as {
      error?: string; callId?: string; status?: string;
    };
    if (body.error === 'CALL_ALREADY_ACTIVE' && body.callId) {
      throw new CallActiveError(body.callId, body.status ?? 'calling');
    }
    // Legacy / unexpected 409 shape — fall through to generic error
    throw new Error(body.error ?? 'createCall failed (HTTP 409)');
  }

  await throwOnError(res, 'createCall');
  const data = await res.json() as { call: CallRecord };
  return data.call;
}

/**
 * Fail all active calls involving the authenticated user. This is the
 * explicit recovery path for a user who chooses to abandon a blocked session.
 */
export async function forceCleanupCalls(): Promise<{ cleanedCount: number; callIds: string[] }> {
  const res = await authedFetch(`${BASE_URL}/calls/force-cleanup`, {
    method: 'POST',
  });
  await throwOnError(res, 'forceCleanupCalls');
  const data = await res.json() as { cleanedCount?: number; callIds?: string[] };
  return {
    cleanedCount: data.cleanedCount ?? 0,
    callIds: data.callIds ?? [],
  };
}

/**
 * Fetch full call detail with all participants.
 * Requires the caller to be a participant.
 */
export async function getCall(callId: string): Promise<CallRecord> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}`);
  await throwOnError(res, 'getCall');
  const data = await res.json() as { call: CallRecord };
  return data.call;
}

/**
 * Record that the current user's device is ringing.
 * Transitions participant status from invited → ringing.
 */
export async function markRinging(callId: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/ringing`, {
    method: 'POST',
  });
  await throwOnError(res, 'markRinging');
}

/**
 * Keep an active call alive while the app is connected. The server uses this
 * timestamp to distinguish a live session from a process that was killed.
 */
export async function heartbeatCall(callId: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/heartbeat`, {
    method: 'POST',
  });
  if (!res.ok && res.status === 409) return;
  await throwOnError(res, 'heartbeatCall');
}

/**
 * Accept an incoming call.
 * Transitions participant status to joined and call status to connected.
 */
export async function acceptCall(callId: string): Promise<CallRecord> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/accept`, {
    method: 'POST',
  });
  await throwOnError(res, 'acceptCall');
  const data = await res.json() as { call: CallRecord };
  return data.call;
}

/**
 * Decline an incoming call.
 * For 1-to-1 calls this closes the call; for group calls others may still accept.
 * Returns silently on 409 — the call may already be in a terminal state (stale decline).
 */
export async function declineCall(callId: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/decline`, {
    method: 'POST',
  });
  if (!res.ok && res.status === 409) return; // stale-decline guard — safe to dismiss
  await throwOnError(res, 'declineCall');
}

/**
 * Mark a call as failed due to a connection or media error.
 * Only valid while the call is not yet in a final state.
 * Returns silently on 409 — call may already be finalised.
 */
export async function failCall(callId: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/fail`, {
    method: 'POST',
  });
  if (!res.ok && res.status === 409) return; // already final — harmless
  if (!res.ok) {
    console.warn('[failCall] HTTP', res.status, callId);
  }
}

/**
 * Cancel an outgoing call before it connects.
 * Only the call creator can cancel.
 */
export async function cancelCall(callId: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/cancel`, {
    method: 'POST',
  });
  await throwOnError(res, 'cancelCall');
}

/**
 * End a connected call (usable by any active participant).
 * Sets call status to completed and marks all remaining participants as left.
 */
export async function endCall(callId: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/end`, {
    method: 'POST',
  });
  await throwOnError(res, 'endCall');
}

/**
 * Leave a group call without ending it for others.
 * If only one active participant remains after the leave, the call is auto-completed.
 */
export async function leaveCall(callId: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/leave`, {
    method: 'POST',
  });
  await throwOnError(res, 'leaveCall');
}

/**
 * Add a new participant to a connected call.
 * Only the call host (creator) can add participants. No fixed participant cap.
 */
export async function addParticipant(
  callId: string,
  userId: string
): Promise<CallParticipant> {
  const res = await authedFetch(`${BASE_URL}/calls/${callId}/participants`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ userId }),
  });
  await throwOnError(res, 'addParticipant');
  const data = await res.json() as { participant: CallParticipant };
  return data.participant;
}

/**
 * Remove a participant from a call.
 * Only the call host (creator) can remove others.
 * Use leaveCall() to leave yourself.
 */
export async function removeParticipant(
  callId: string,
  userId: string
): Promise<void> {
  const res = await authedFetch(
    `${BASE_URL}/calls/${callId}/participants/${userId}`,
    { method: 'DELETE' }
  );
  await throwOnError(res, 'removeParticipant');
}

/**
 * Fetch the authenticated user's call history (newest first, max 100).
 * Includes computed direction (incoming/outgoing) and effectiveStatus (missed etc.).
 */
export async function getCallHistory(): Promise<CallHistoryItem[]> {
  const res = await authedFetch(`${BASE_URL}/calls/history`);
  await throwOnError(res, 'getCallHistory');
  const data = await res.json() as { calls: CallHistoryItem[] };
  return data.calls;
}
