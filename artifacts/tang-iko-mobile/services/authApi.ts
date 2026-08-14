/**
 * Auth API service for Tang Ikô.
 *
 * In development (__DEV__), all calls are mocked locally so the UI is
 * fully testable without a running backend. Replace the mock blocks with
 * real fetch calls once POST /api/auth/send-otp and /api/auth/verify-otp
 * are implemented on the Express server.
 */

const BASE_URL = `https://${process.env.EXPO_PUBLIC_DOMAIN ?? 'localhost'}/api`;

/** Send a 6-digit OTP to the given E.164 phone number. */
export async function sendOtp(phone: string): Promise<void> {
  if (__DEV__) {
    await delay(900);
    return; // Always succeeds in dev — use code "123456" to verify
  }
  const res = await fetch(`${BASE_URL}/auth/send-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { message?: string }).message ?? 'Failed to send OTP');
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
  const res = await fetch(`${BASE_URL}/auth/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, code }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { message?: string }).message ?? 'Invalid code');
  }
  return res.json() as Promise<VerifyOtpResult>;
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
