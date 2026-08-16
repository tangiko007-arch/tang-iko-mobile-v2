/**
 * Auth & profile API service for Tang Ikô.
 *
 * All calls target the live backend unconditionally.
 * EXPO_PUBLIC_DOMAIN must be set (baked in via eas.json build.env) so that
 * BASE_URL resolves to the live backend.
 */

// EXPO_PUBLIC_DOMAIN is a full origin (e.g. "https://mobiles.tangiko.com").
const _origin = (process.env.EXPO_PUBLIC_DOMAIN ?? '').replace(/\/$/, '');
const BASE_URL = _origin ? `${_origin}/api` : 'https://localhost/api';

if (!_origin) {
  console.error(
    '[authApi] EXPO_PUBLIC_DOMAIN is not set — API calls will target ' +
    '"https://localhost/api" and fail on device. Set it in eas.json build.env.'
  );
}

console.log(`[authApi] BASE_URL = ${BASE_URL}`);

// ─── Types ────────────────────────────────────────────────────────────────────

export interface VerifyOtpResult {
  accessToken: string;
  refreshToken: string;
  userId: string;
  isNewUser: boolean;
  isOnboarded: boolean;
  isAdmin?: boolean;
  avatarUrl?: string | null;
  role?: string;
  fullName?: string | null;
  lga?: string | null;
  approvalStatus?: string | null;
}

export interface UpdateProfileInput {
  fullName?: string;
  lga?: string;
  state?: string;
  avatarUrl?: string | null;
}

export interface UpdateProfileResult {
  success: boolean;
  user: {
    id: string;
    phone: string;
    fullName: string | null;
    lga: string | null;
    state: string | null;
    avatarUrl: string | null;
    isAdmin: boolean;
  };
}

export interface SaveProfileInput {
  fullName: string;
  role: string;
  lga: string;
  gender?: 'male' | 'female';
  emergencyContact?: string;
}

export interface SaveProfileResult {
  success: boolean;
  user: {
    id: string;
    phone: string;
    fullName: string | null;
    occupationRole: string | null;
    state: string;
    lga: string | null;
    role: string;
    approvalStatus: string | null;
    isOnboarded: boolean;
    gender: string | null;
    emergencyContact: string | null;
  };
}

export interface EmergencyRequestResult {
  success: boolean;
  requestId: string;
  status: string;
  message: string;
  dispatchedTo: string | null;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

/** Send a 6-digit OTP to the given phone number. */
export async function sendOtp(phone: string): Promise<void> {
  const url = `${BASE_URL}/auth/send-otp`;
  console.log(`[authApi] POST ${url}  phone=${phone}`);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { message?: string; error?: string }).message
        ?? (body as { error?: string }).error
        ?? 'Failed to send OTP');
    }
  } catch (err) {
    console.error(`[authApi] sendOtp FAILED — url=${url}  error=${String(err)}`);
    throw err;
  }
}

/** Verify the 6-digit OTP. Returns tokens + onboarding state. */
export async function verifyOtp(
  phone: string,
  code: string
): Promise<VerifyOtpResult> {
  const url = `${BASE_URL}/auth/verify-otp`;
  console.log(`[authApi] POST ${url}  phone=${phone}`);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, code }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { message?: string; error?: string }).message
        ?? (body as { error?: string }).error
        ?? 'Invalid code');
    }
    return res.json() as Promise<VerifyOtpResult>;
  } catch (err) {
    console.error(`[authApi] verifyOtp FAILED — url=${url}  error=${String(err)}`);
    throw err;
  }
}

// ─── Profile ──────────────────────────────────────────────────────────────────

/** Save onboarding profile. Sets isOnboarded = true on the backend. */
export async function saveProfile(
  input: SaveProfileInput,
  accessToken: string
): Promise<SaveProfileResult> {
  const url = `${BASE_URL}/user/profile`;
  console.log(`[authApi] POST ${url}`);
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
      throw new Error((body as { error?: string }).error ?? 'Failed to save profile');
    }
    return res.json() as Promise<SaveProfileResult>;
  } catch (err) {
    console.error(`[authApi] saveProfile FAILED — url=${url}  error=${String(err)}`);
    throw err;
  }
}

/** Update an already-onboarded user's profile (name, LGA, avatar). */
export async function updateProfile(
  input: UpdateProfileInput,
  accessToken: string
): Promise<UpdateProfileResult> {
  const url = `${BASE_URL}/user/update-profile`;
  console.log(`[authApi] POST ${url}`);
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
      throw new Error((body as { error?: string }).error ?? 'Failed to update profile');
    }
    return res.json() as Promise<UpdateProfileResult>;
  } catch (err) {
    console.error(`[authApi] updateProfile FAILED — ${String(err)}`);
    throw err;
  }
}

// ─── Emergency ────────────────────────────────────────────────────────────────

/** Request an emergency on-ground interpreter dispatch. */
export async function requestEmergencyInterpreter(
  input: { addressDetails?: string; latitude?: number; longitude?: number; situationDescription?: string },
  accessToken: string
): Promise<EmergencyRequestResult> {
  const url = `${BASE_URL}/emergency/request-interpreter`;
  console.log(`[authApi] POST ${url}`);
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
      throw new Error((body as { error?: string }).error ?? 'Failed to submit emergency request');
    }
    return res.json() as Promise<EmergencyRequestResult>;
  } catch (err) {
    console.error(`[authApi] requestEmergencyInterpreter FAILED — url=${url}  error=${String(err)}`);
    throw err;
  }
}

// ─── User ─────────────────────────────────────────────────────────────────────

export interface CurrentUserResult {
  id:             string;
  phone:          string;
  fullName:       string | null;
  lga:            string | null;
  state:          string | null;
  avatarUrl:      string | null;
  role:           string;
  approvalStatus: string | null;
  isOnboarded:    boolean;
  isAdmin:        boolean;
}

/** Fetch the current user's live profile (forces fresh isAdmin state). */
export async function fetchCurrentUser(accessToken: string): Promise<CurrentUserResult> {
  const url = `${BASE_URL}/user/me`;
  console.log(`[authApi] GET ${url}`);
  try {
    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { error?: string }).error ?? 'Failed to fetch user');
    }
    return res.json() as Promise<CurrentUserResult>;
  } catch (err) {
    console.error(`[authApi] fetchCurrentUser FAILED — ${String(err)}`);
    throw err;
  }
}
