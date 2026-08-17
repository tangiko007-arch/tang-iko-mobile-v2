/**
 * Auth & profile API service for Tang Ikô.
 *
 * All calls target the live backend unconditionally.
 * EXPO_PUBLIC_DOMAIN must be set (baked in via eas.json build.env) so that
 * BASE_URL resolves to the live backend.
 */

import { authedFetch, BASE_URL } from '@/services/apiClient';

if (!(process.env.EXPO_PUBLIC_DOMAIN ?? '')) {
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
}

/** Result returned by POST /api/user/avatar (FIX-023). */
export interface UploadAvatarResult {
  avatarUrl: string; // public GCS URL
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

/**
 * Save onboarding profile. Sets isOnboarded = true on the backend.
 *
 * Uses a plain fetch (not authedFetch) with the explicit accessToken because
 * this is called during onboarding — before saveSession has been called —
 * so the AuthContext session ref is null and authedFetch would send no token.
 *
 * Throws an error with a `.status` property so callers can distinguish
 * 401 / 4xx validation / 5xx server failures from network errors.
 */
export async function saveProfile(
  input: SaveProfileInput,
  accessToken: string,
): Promise<SaveProfileResult> {
  const url = `${BASE_URL}/user/profile`;
  console.log(`[authApi] POST ${url}`);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}) as Record<string, unknown>);
      const message = (body as { error?: string }).error ?? 'Failed to save profile';
      // Attach status so the caller can show the right error message
      throw Object.assign(new Error(message), { status: res.status });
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
  _accessToken: string   // kept for call-site compatibility; token injected by authedFetch
): Promise<UpdateProfileResult> {
  const url = `${BASE_URL}/user/update-profile`;
  console.log(`[authApi] POST ${url}`);
  try {
    const res = await authedFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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

// ─── Avatar upload ────────────────────────────────────────────────────────────

/**
 * Upload a resized avatar image to the backend via multipart/form-data.
 *
 * The imageUri must be a file:// URI produced by expo-image-manipulator (or
 * expo-image-picker without base64) — NOT a data: URI.
 *
 * The backend requires the field name "avatar".
 * No Content-Type header is set manually; React Native's fetch handles the
 * multipart boundary automatically when body is FormData.
 *
 * Returns the confirmed public GCS URL which should be persisted in the session.
 */
export async function uploadAvatar(imageUri: string): Promise<UploadAvatarResult> {
  const url = `${BASE_URL}/user/avatar`;
  console.log(`[authApi] POST ${url} (avatar upload)`);

  // FormData with the file — React Native accepts { uri, name, type }
  const formData = new FormData();
  formData.append('avatar', {
    uri:  imageUri,
    name: 'avatar.jpg',
    type: 'image/jpeg',
  } as unknown as Blob);

  try {
    // authedFetch: injects Authorization header but does NOT override Content-Type
    // so the multipart boundary is set correctly by the RN runtime
    const res = await authedFetch(url, {
      method: 'POST',
      body:   formData,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(
        (body as { error?: string }).error ??
        'Could not update your profile picture. Please try again.'
      );
    }
    return res.json() as Promise<UploadAvatarResult>;
  } catch (err) {
    console.error(`[authApi] uploadAvatar FAILED — ${String(err)}`);
    throw err;
  }
}

// ─── Emergency ────────────────────────────────────────────────────────────────

/** Request an emergency on-ground interpreter dispatch. */
export async function requestEmergencyInterpreter(
  input: { addressDetails?: string; latitude?: number; longitude?: number; situationDescription?: string },
  _accessToken: string   // kept for call-site compatibility; token injected by authedFetch
): Promise<EmergencyRequestResult> {
  const url = `${BASE_URL}/emergency/request-interpreter`;
  console.log(`[authApi] POST ${url}`);
  try {
    const res = await authedFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
export async function fetchCurrentUser(
  _accessToken: string   // kept for call-site compatibility; token injected by authedFetch
): Promise<CurrentUserResult> {
  const url = `${BASE_URL}/user/me`;
  console.log(`[authApi] GET ${url}`);
  try {
    const res = await authedFetch(url);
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
