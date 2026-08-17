/**
 * Booking API service for Tang Ikô.
 *
 * All data is loaded from the real backend (PostgreSQL).
 * EXPO_PUBLIC_DOMAIN must be set via eas.json build.env for production builds.
 *
 * FIX-018:
 *  - getAvailableInterpreters now requires auth (uses authedFetch)
 *  - MyBooking includes scheduledStart, scheduledEnd, isUpcoming
 *  - getMyBookings returns all bookings (past + upcoming)
 *
 * FIX-021:
 *  - InterpreterBooking type for interpreter-side schedule
 *  - getInterpreterBookings() — GET /api/bookings/interpreter
 *  - acceptBooking(bookingId) — POST /api/bookings/:id/accept
 *  - rejectBooking(bookingId) — POST /api/bookings/:id/reject
 *
 * FIX-022:
 *  - cancelBooking(bookingId)                   — POST /api/bookings/:id/cancel
 *  - rescheduleBooking(bookingId, RescheduleInput) — POST /api/bookings/:id/reschedule
 */

import { authedFetch, BASE_URL } from '@/services/apiClient';

// ─── Types ────────────────────────────────────────────────────────────────────

/** A real Tang Ikô user who is an approved interpreter, free for the slot. */
export interface Interpreter {
  id: string;
  name: string;           // users.full_name
  avatarUrl: string | null;
  lga: string | null;
  state: string | null;
  rating: number;         // from shadow interpreters row if available, else 0
  totalReviews: number;
  languages: string[];
  specialty: string;
  bio: string;
  availableSlots: string[];
}

export interface BookingInput {
  interpreterId: string;
  serviceType: string;
  preferredLanguage: string;
  purpose: string;
  bookingDate: string;   // YYYY-MM-DD
  startTime: string;     // HH:MM
  duration: number;      // minutes (1-480)
  description?: string;
  specialRequests?: string;
}

export interface BookingResult {
  success: boolean;
  bookingId: string;
  status: string;
  interpreterName: string;
  bookingDate: string;
  startTime: string;
  duration: number;
  serviceType: string;
  preferredLanguage: string;
  purpose: string;
}

export interface MyBooking {
  id: string;
  serviceType: string;
  preferredLanguage: string;
  purpose: string;
  bookingDate: string;
  startTime: string;
  duration: number;
  status: string;
  createdAt: string;
  scheduledStart: string | null;  // ISO string TIMESTAMPTZ
  scheduledEnd: string | null;    // ISO string TIMESTAMPTZ
  isUpcoming: boolean;
  interpreter: {
    id: string;
    name: string;
    avatarUrl: string | null;
  };
}

/**
 * Booking as seen from the interpreter side.
 * Returned by GET /api/bookings/interpreter.
 */
export interface InterpreterBooking {
  id: string;
  requesterId: string;
  requesterName: string | null;   // users.full_name — null if not set
  requesterPhone: string;
  scheduledStart: string | null;  // ISO string TIMESTAMPTZ
  scheduledEnd: string | null;    // ISO string TIMESTAMPTZ
  bookingDate: string;            // YYYY-MM-DD (WAT reference)
  startTime: string;              // HH:MM
  duration: number;               // minutes
  serviceType: string;
  language: string;               // preferred_language from the booking
  status: string;
  createdAt: string;
}

export interface BookingActionResult {
  success: boolean;
  status: string;
  bookingId: string;
}

export interface RescheduleInput {
  date:      string;   // YYYY-MM-DD
  startTime: string;   // HH:MM
  duration:  number;   // minutes (1-480)
}

export interface RescheduleResult {
  success:        boolean;
  bookingId:      string;
  status:         string;
  scheduledStart: string | null;
  scheduledEnd:   string | null;
  date:           string;
  startTime:      string;
  duration:       number;
}

// ─── API calls ────────────────────────────────────────────────────────────────

/**
 * Fetch real approved interpreters who are free for the given slot.
 * Auth required — uses authedFetch so the JWT is included.
 */
export async function getAvailableInterpreters(
  date: string,
  startTime: string,
  duration: number,
  language?: string,
  serviceType?: string,
): Promise<Interpreter[]> {
  const params = new URLSearchParams({
    date,
    startTime,
    duration: String(duration),
  });
  if (language)    params.set('language', language);
  if (serviceType) params.set('serviceType', serviceType);

  const url = `${BASE_URL}/interpreters/available?${params.toString()}`;
  console.log(`[bookingApi] GET ${url}`);
  try {
    const res = await authedFetch(url);
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string };
      throw new Error(body.error ?? `Server error ${res.status}`);
    }
    const data = await res.json() as { interpreters: Interpreter[] };
    return data.interpreters;
  } catch (err) {
    console.error(`[bookingApi] getAvailableInterpreters FAILED — ${String(err)}`);
    throw err;
  }
}

/** Create a new scheduled booking session. */
export async function createBooking(
  input: BookingInput,
  _accessToken: string   // kept for call-site compatibility; token injected by authedFetch
): Promise<BookingResult> {
  const url = `${BASE_URL}/bookings/create`;
  console.log(`[bookingApi] POST ${url}`);
  try {
    const res = await authedFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string };
      throw new Error(body.error ?? `Server error ${res.status}`);
    }
    return res.json() as Promise<BookingResult>;
  } catch (err) {
    console.error(`[bookingApi] createBooking FAILED — ${String(err)}`);
    throw err;
  }
}

/** Fetch all bookings for the authenticated user (upcoming + past). */
export async function getMyBookings(
  _accessToken: string   // kept for call-site compatibility; token injected by authedFetch
): Promise<MyBooking[]> {
  const url = `${BASE_URL}/bookings/my-bookings`;
  console.log(`[bookingApi] GET ${url}`);
  try {
    const res = await authedFetch(url);
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string };
      throw new Error(body.error ?? `Server error ${res.status}`);
    }
    const data = await res.json() as { bookings: MyBooking[] };
    return data.bookings;
  } catch (err) {
    console.error(`[bookingApi] getMyBookings FAILED — ${String(err)}`);
    throw err;
  }
}

/**
 * Fetch all bookings assigned to the authenticated interpreter.
 * The server verifies role = interpreter AND approval_status = approved.
 * Identity comes from the JWT — no interpreter ID is passed in the request.
 */
export async function getInterpreterBookings(): Promise<InterpreterBooking[]> {
  const url = `${BASE_URL}/bookings/interpreter`;
  console.log(`[bookingApi] GET ${url}`);
  try {
    const res = await authedFetch(url);
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string };
      throw new Error(body.error ?? `Server error ${res.status}`);
    }
    const data = await res.json() as { bookings: InterpreterBooking[] };
    return data.bookings;
  } catch (err) {
    console.error(`[bookingApi] getInterpreterBookings FAILED — ${String(err)}`);
    throw err;
  }
}

/**
 * Accept a pending booking as the assigned interpreter.
 * The server performs an atomic single-UPDATE with all precondition guards.
 * Throws on 409 (stale state) so the caller can handle gracefully.
 */
export async function acceptBooking(bookingId: string): Promise<BookingActionResult> {
  const url = `${BASE_URL}/bookings/${bookingId}/accept`;
  console.log(`[bookingApi] POST ${url}`);
  try {
    const res = await authedFetch(url, { method: 'POST' });
    const body = await res.json().catch(() => ({})) as {
      success?: boolean; status?: string; bookingId?: string; error?: string;
    };
    if (!res.ok) {
      const err = new Error(body.error ?? `Server error ${res.status}`) as Error & { status: number };
      err.status = res.status;
      throw err;
    }
    return {
      success:   body.success  ?? true,
      status:    body.status   ?? 'accepted',
      bookingId: body.bookingId ?? bookingId,
    };
  } catch (err) {
    console.error(`[bookingApi] acceptBooking FAILED — ${String(err)}`);
    throw err;
  }
}

/**
 * Reject a pending booking as the assigned interpreter.
 * The server performs an atomic single-UPDATE with all precondition guards.
 * Throws on 409 (stale state) so the caller can handle gracefully.
 */
export async function rejectBooking(bookingId: string): Promise<BookingActionResult> {
  const url = `${BASE_URL}/bookings/${bookingId}/reject`;
  console.log(`[bookingApi] POST ${url}`);
  try {
    const res = await authedFetch(url, { method: 'POST' });
    const body = await res.json().catch(() => ({})) as {
      success?: boolean; status?: string; bookingId?: string; error?: string;
    };
    if (!res.ok) {
      const err = new Error(body.error ?? `Server error ${res.status}`) as Error & { status: number };
      err.status = res.status;
      throw err;
    }
    return {
      success:   body.success  ?? true,
      status:    body.status   ?? 'rejected',
      bookingId: body.bookingId ?? bookingId,
    };
  } catch (err) {
    console.error(`[bookingApi] rejectBooking FAILED — ${String(err)}`);
    throw err;
  }
}

/**
 * Cancel an upcoming booking as the requester.
 * Only pending/confirmed/accepted bookings with a future scheduled_start can be cancelled.
 * Throws on 409 (already terminal or past) so the caller can handle gracefully.
 */
export async function cancelBooking(bookingId: string): Promise<BookingActionResult> {
  const url = `${BASE_URL}/bookings/${bookingId}/cancel`;
  console.log(`[bookingApi] POST ${url}`);
  try {
    const res = await authedFetch(url, { method: 'POST' });
    const body = await res.json().catch(() => ({})) as {
      success?: boolean; status?: string; bookingId?: string; error?: string;
    };
    if (!res.ok) {
      const err = new Error(body.error ?? `Server error ${res.status}`) as Error & { status: number };
      (err as Error & { status: number }).status = res.status;
      throw err;
    }
    return {
      success:   body.success  ?? true,
      status:    body.status   ?? 'cancelled',
      bookingId: body.bookingId ?? bookingId,
    };
  } catch (err) {
    console.error(`[bookingApi] cancelBooking FAILED — ${String(err)}`);
    throw err;
  }
}

/**
 * Reschedule an upcoming booking as the requester.
 * The server validates the new slot, runs a transaction with an advisory lock,
 * and re-checks availability excluding the current booking.
 * If the booking was accepted/confirmed it reverts to pending so the interpreter
 * must re-approve the new time.
 * Throws on 409 (conflict / terminal state) so the caller can surface the right error.
 */
export async function rescheduleBooking(
  bookingId: string,
  input: RescheduleInput,
): Promise<RescheduleResult> {
  const url = `${BASE_URL}/bookings/${bookingId}/reschedule`;
  console.log(`[bookingApi] POST ${url}`);
  try {
    const res = await authedFetch(url, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(input),
    });
    const body = await res.json().catch(() => ({})) as Partial<RescheduleResult> & { error?: string };
    if (!res.ok) {
      const err = new Error(body.error ?? `Server error ${res.status}`) as Error & { status: number };
      err.status = res.status;
      throw err;
    }
    return {
      success:        body.success        ?? true,
      bookingId:      body.bookingId      ?? bookingId,
      status:         body.status         ?? 'pending',
      scheduledStart: body.scheduledStart ?? null,
      scheduledEnd:   body.scheduledEnd   ?? null,
      date:           body.date           ?? input.date,
      startTime:      body.startTime      ?? input.startTime,
      duration:       body.duration       ?? input.duration,
    };
  } catch (err) {
    console.error(`[bookingApi] rescheduleBooking FAILED — ${String(err)}`);
    throw err;
  }
}
