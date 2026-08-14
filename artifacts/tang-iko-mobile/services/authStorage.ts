import * as SecureStore from 'expo-secure-store';

const SESSION_KEY = 'tangiko_auth_session_v1';

export const USER_ROLES = [
  'deaf_user',
  'doctor_nurse',
  'interpreter',
  'family_member',
  'hearing_user',
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export interface SessionUser {
  id: string;
  phone: string;
  role: UserRole;
  approvalStatus: 'approved' | 'pending_approval' | null;
  gender?: 'male' | 'female';
  lga?: string;
  fullName?: string;
  pronouns?: string;
  emergencyContact?: string;
  dialectTags?: string[];
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

export async function saveAuthSession(session: AuthSession): Promise<void> {
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
}

export async function getAuthSession(): Promise<AuthSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

export async function clearAuthSession(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(SESSION_KEY);
  } catch {
    // Already cleared or never set — safe to ignore
  }
}
