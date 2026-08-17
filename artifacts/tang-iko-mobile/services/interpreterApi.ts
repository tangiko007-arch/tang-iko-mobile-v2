/**
 * interpreterApi.ts
 *
 * HOTFIX-003 — Immediate interpreter discovery for the "Find an Interpreter" flow.
 * Distinct from bookingApi.ts (scheduled booking availability).
 *
 * getImmediateInterpreters() → GET /api/interpreters/immediate
 *   Returns approved interpreters with availability = 'available'.
 *   No date/time params required — this is for right-now calling, not scheduling.
 */

import { authedFetch, BASE_URL } from '@/services/apiClient';

// ─── Types ────────────────────────────────────────────────────────────────────

/** An approved Tang Ikô interpreter who is available for an immediate call. */
export interface ImmediateInterpreter {
  /** users.id UUID — used as participantIds when creating a call */
  id: string;
  fullName: string;
  avatarUrl: string | null;
  lga: string | null;
  state: string | null;
  availability: string;
}

// ─── API function ─────────────────────────────────────────────────────────────

/**
 * Fetch all approved interpreters currently available for immediate calling.
 * Uses authedFetch — requires a valid session.
 * Throws on network error or non-2xx response.
 */
export async function getImmediateInterpreters(): Promise<ImmediateInterpreter[]> {
  const res = await authedFetch(`${BASE_URL}/interpreters/immediate`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as Record<string, unknown>);
    const msg = (body as { error?: string }).error;
    throw new Error(msg ?? `Failed to fetch interpreters (HTTP ${res.status})`);
  }
  const data = await res.json() as { interpreters: ImmediateInterpreter[] };
  return data.interpreters;
}
