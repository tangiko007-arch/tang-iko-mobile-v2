/**
 * Booking API service for Tang Ikô.
 *
 * Covers interpreter discovery and session booking.
 * In __DEV__, all calls return rich mock data so the UI works without a backend.
 * In production builds, EXPO_PUBLIC_DOMAIN must be set (baked in via eas.json).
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

// ─── Mock data (DEV only) ─────────────────────────────────────────────────────

const MOCK_INTERPRETERS: Interpreter[] = [
  {
    id: '11111111-1111-1111-1111-000000000001',
    name: 'Emeka I.',
    avatarUrl: null,
    rating: 4.9,
    totalReviews: 48,
    languages: ['Nigerian Sign Language', 'American Sign Language'],
    availableSlots: [],
  },
  {
    id: '11111111-1111-1111-1111-000000000002',
    name: 'Blessing A.',
    avatarUrl: null,
    rating: 4.8,
    totalReviews: 35,
    languages: ['Nigerian Sign Language', 'British Sign Language'],
    availableSlots: [],
  },
  {
    id: '11111111-1111-1111-1111-000000000003',
    name: 'John E.',
    avatarUrl: null,
    rating: 4.7,
    totalReviews: 62,
    languages: ['Nigerian Sign Language', 'American Sign Language', 'Hausa Sign Language'],
    availableSlots: [],
  },
  {
    id: '11111111-1111-1111-1111-000000000004',
    name: 'Anita U.',
    avatarUrl: null,
    rating: 5.0,
    totalReviews: 21,
    languages: ['Nigerian Sign Language', 'Yoruba Sign Language'],
    availableSlots: [],
  },
];

// ─── API calls ────────────────────────────────────────────────────────────────

/** Fetch interpreters available for a given date/time/duration. */
export async function getAvailableInterpreters(
  date: string,
  startTime: string,
  duration: number
): Promise<Interpreter[]> {
  if (__DEV__) {
    await delay(1000);
    return MOCK_INTERPRETERS;
  }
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
  if (__DEV__) {
    await delay(1200);
    const interp = MOCK_INTERPRETERS.find((i) => i.id === input.interpreterId);
    return {
      success:           true,
      bookingId:         `dev_booking_${Date.now()}`,
      status:            'pending',
      interpreterName:   interp?.name ?? 'Interpreter',
      bookingDate:       input.bookingDate,
      startTime:         input.startTime,
      duration:          input.duration,
      serviceType:       input.serviceType,
      preferredLanguage: input.preferredLanguage,
      purpose:           input.purpose,
    };
  }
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
  if (__DEV__) {
    await delay(800);
    return [];
  }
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

// ─── Helpers ──────────────────────────────────────────────────────────────────

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
