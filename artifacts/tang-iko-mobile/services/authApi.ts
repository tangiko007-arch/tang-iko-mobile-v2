/**
 * Auth API service for Tang Ikô.
 *
 * In development (__DEV__), all calls are mocked locally so the UI is
 * fully testable without a running backend.
 *
 * In production builds, EXPO_PUBLIC_DOMAIN must be set (baked in via .env
 * or eas.json build.env) so that BASE_URL resolves to the live Replit backend.
 */

// EXPO_PUBLIC_DOMAIN is a full origin (e.g. "https://mobiles.tangiko.com").
// Strip any trailing slash so the /api path appends cleanly.
const _origin = (process.env.EXPO_PUBLIC_DOMAIN ?? '').replace(/\/$/, '');
const BASE_URL = _origin ? `${_origin}/api` : 'https://localhost/api';

// Warn loudly at startup if the domain wasn't injected — prevents silent
// "localhost" fallback reaching devices and causing Network request failed.
if (!__DEV__ && !_origin) {
  console.error(
    '[authApi] EXPO_PUBLIC_DOMAIN is not set — API calls will target ' +
    '"https://localhost/api" and fail on device. Set it in .env or eas.json build.env.'
  );
}

console.log(`[authApi] BASE_URL = ${BASE_URL}`);

/** Send a 6-digit OTP to the given E.164 phone number. */
export async function sendOtp(phone: string): Promise<void> {
  if (__DEV__) {
    await delay(900);
    return; // Always succeeds in dev — use code "123456" to verify
  }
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
      throw new Error((body as { message?: string }).message ?? 'Failed to send OTP');
    }
  } catch (err) {
    console.error(`[authApi] sendOtp FAILED — url=${url}  error=${String(err)}`);
    throw err;
  }
}

export interface VerifyOtpResult {
  accessToken: string;
  refreshToken: string;
  userId: string;
  isNewUser: boolean;
}

/** Verify the 6-digit OTP. Returns tokens + whether the user needs onboarding. */
export async function verifyOtp(
  phone: string,
  code: string
): Promise<VerifyOtpResult> {
  if (__DEV__) {
    await delay(900);
    if (code !== '123456') throw new Error('Invalid code — use 123456 in dev');
    return {
      accessToken: `dev_access_${Date.now()}`,
      refreshToken: `dev_refresh_${Date.now()}`,
      userId: `dev_${phone.replace(/\D/g, '')}`,
      isNewUser: true,
    };
  }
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
      throw new Error((body as { message?: string }).message ?? 'Invalid code');
    }
    return res.json() as Promise<VerifyOtpResult>;
  } catch (err) {
    console.error(`[authApi] verifyOtp FAILED — url=${url}  error=${String(err)}`);
    throw err;
  }
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
