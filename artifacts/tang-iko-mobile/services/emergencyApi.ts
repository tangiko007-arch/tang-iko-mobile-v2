/**
 * emergencyApi.ts  (FIX-016)
 *
 * API service for the Tang Ikô emergency interpreter dispatch system.
 *
 * All requests are authenticated via authedFetch (token refresh + 401 signout).
 */

import { authedFetch, BASE_URL } from '@/services/apiClient';

// ─── Domain types ─────────────────────────────────────────────────────────────

export type EmergencyStatus =
  | 'pending'
  | 'searching'
  | 'matched'
  | 'accepted'
  | 'connecting'
  | 'connected'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface EmergencyRequest {
  id:                   string;
  requesterId:          string;
  requesterName:        string | null;
  requesterPhone:       string;
  lga:                  string | null;
  addressDetails:       string | null;
  situationDescription: string | null;
  priority:             string;
  status:               EmergencyStatus;
  matchedInterpreterId: string | null;
  matchedInterpreter:   { id: string; name: string | null; phone: string } | null;
  callId:               string | null;
  createdAt:            string;
  matchedAt:            string | null;
  acceptedAt:           string | null;
  cancelledAt:          string | null;
}

// ─── Internal helper ──────────────────────────────────────────────────────────

async function throwOnError(res: Response, context: string): Promise<void> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `${context} failed (HTTP ${res.status})`);
  }
}

// ─── API functions ────────────────────────────────────────────────────────────

/**
 * Submit an emergency interpreter request.
 * Returns the requestId and initial status ('searching').
 */
export async function requestEmergency(input: {
  addressDetails?:       string;
  latitude?:             number;
  longitude?:            number;
  situationDescription?: string;
  priority?:             'normal' | 'high' | 'emergency';
}): Promise<{ requestId: string; status: string; message: string }> {
  const res = await authedFetch(`${BASE_URL}/emergency/request-interpreter`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(input),
  });
  await throwOnError(res, 'requestEmergency');
  return res.json() as Promise<{ requestId: string; status: string; message: string }>;
}

/**
 * Fetch full detail of an emergency request.
 * Accessible by the requester and any interpreter with a pending offer or who matched.
 */
export async function getEmergencyRequest(id: string): Promise<EmergencyRequest> {
  const res = await authedFetch(`${BASE_URL}/emergency/${id}`);
  await throwOnError(res, 'getEmergencyRequest');
  const data = await res.json() as { request: EmergencyRequest };
  return data.request;
}

/**
 * Fetch all pending emergency offers for the authenticated interpreter.
 */
export async function getMyEmergencyOffers(): Promise<EmergencyRequest[]> {
  const res = await authedFetch(`${BASE_URL}/emergency/my-offers`);
  await throwOnError(res, 'getMyEmergencyOffers');
  const data = await res.json() as { offers: EmergencyRequest[] };
  return data.offers;
}

/**
 * Interpreter accepts an emergency request (atomic — only one interpreter wins).
 * On 409 the request was already taken by someone else.
 * Returns the real callId.
 */
export async function acceptEmergency(id: string): Promise<{ callId: string }> {
  const res = await authedFetch(`${BASE_URL}/emergency/${id}/accept`, {
    method: 'POST',
  });
  await throwOnError(res, 'acceptEmergency');
  return res.json() as Promise<{ callId: string }>;
}

/**
 * Interpreter declines an emergency offer.
 * The request remains 'searching' so other interpreters may still accept.
 * Returns silently on 409 (stale).
 */
export async function declineEmergency(id: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/emergency/${id}/decline`, {
    method: 'POST',
  });
  if (!res.ok && res.status === 409) return; // already responded — safe to ignore
  await throwOnError(res, 'declineEmergency');
}

/**
 * Requester cancels an emergency request.
 * Only valid while status is 'pending' or 'searching'.
 */
export async function cancelEmergency(id: string): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/emergency/${id}/cancel`, {
    method: 'POST',
  });
  await throwOnError(res, 'cancelEmergency');
}

/**
 * Fetch the authenticated interpreter's current availability from the backend.
 * Returns 'available' as a safe fallback if the field is absent.
 */
export async function getMyAvailability(): Promise<'available' | 'busy' | 'offline'> {
  const res = await authedFetch(`${BASE_URL}/user/me`);
  await throwOnError(res, 'getMyAvailability');
  const data = await res.json() as { availability?: string };
  const v = data.availability;
  if (v === 'busy' || v === 'offline') return v;
  return 'available';
}

/**
 * Fetch the authenticated interpreter's current active emergency assignment.
 * Returns null when there is no active assignment (interpreter is free).
 */
export async function getMyActiveAssignment(): Promise<EmergencyRequest | null> {
  const res = await authedFetch(`${BASE_URL}/emergency/my-active`);
  await throwOnError(res, 'getMyActiveAssignment');
  const data = await res.json() as { assignment: EmergencyRequest | null };
  return data.assignment;
}

/**
 * Interpreter updates their availability.
 * 'available' — ready for dispatch
 * 'busy'      — on an active call
 * 'offline'   — not accepting requests
 */
export async function updateAvailability(
  availability: 'available' | 'busy' | 'offline'
): Promise<void> {
  const res = await authedFetch(`${BASE_URL}/emergency/availability`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ availability }),
  });
  await throwOnError(res, 'updateAvailability');
}
