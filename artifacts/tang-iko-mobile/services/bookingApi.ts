/**
 * Booking API service for Tang Ikô.
 *
 * All data is loaded from the real backend (PostgreSQL).
 * EXPO_PUBLIC_DOMAIN must be set via eas.json build.env for production builds.
 */

const _origin = (process.env.EXPO_PUBLIC_DOMAIN ?? '').replace(/\/$/, '');
const BASE_URL = _origin ? `${_origin}/api` : 'https://localhost/api';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Interpreter {
  id: string;
  name: string;
  avatarUrl: string | null;
  rating: number;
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
  duration: number;      // minutes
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
  interpreter: {
    id: string;
    name: string;
    rating: number;
    avatarUrl: string | null;
  };
}

// ─── API calls ────────────────────────────────────────────────────────────────

/** Fetch interpreters available for a given date/time/duration. */
export async function getAvailableInterpreters(
  date: string,
  startTime: string,
  duration: number
): Promise<Interpreter[]> {
  const url = `${BASE_URL}/interpreters/available?date=${encodeURIComponent(date)}&startTime=${encodeURIComponent(startTime)}&duration=${duration}`;
  console.log(`[bookingApi] GET ${url}`);
  try {
    const res = await fetch(url);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { error?: string }).error ?? 'Failed to fetch interpreters');
    }
    const data = (await res.json()) as { interpreters: Interpreter[] };
    return data.interpreters;
  } catch (err) {
    console.error(`[bookingApi] getAvailableInterpreters FAILED — ${String(err)}`);
    throw err;
  }
}

/** Create a new scheduled booking session. */
export async function createBooking(
  input: BookingInput,
  accessToken: string
): Promise<BookingResult> {
  const url = `${BASE_URL}/bookings/create`;
  console.log(`[bookingApi] POST ${url}`);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { error?: string }).error ?? 'Failed to create booking');
    }
    return res.json() as Promise<BookingResult>;
  } catch (err) {
    console.error(`[bookingApi] createBooking FAILED — ${String(err)}`);
    throw err;
  }
}

/** Fetch the authenticated user's active/upcoming bookings. */
export async function getMyBookings(accessToken: string): Promise<MyBooking[]> {
  const url = `${BASE_URL}/bookings/my-bookings`;
  console.log(`[bookingApi] GET ${url}`);
  try {
    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { error?: string }).error ?? 'Failed to fetch bookings');
    }
    const data = (await res.json()) as { bookings: MyBooking[] };
    return data.bookings;
  } catch (err) {
    console.error(`[bookingApi] getMyBookings FAILED — ${String(err)}`);
    throw err;
  }
}
