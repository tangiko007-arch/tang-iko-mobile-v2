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
import { recordDiagnosticCheckpoint } from '@/services/diagnosticLogger';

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
 * Throws on network error, non-2xx response, non-array envelope, or any item
 * missing required id/fullName string fields (all-or-nothing validation).
 *
 * Never logs interpreter IDs or names in diagnostic metadata.
 */
export async function getImmediateInterpreters(): Promise<ImmediateInterpreter[]> {
  await recordDiagnosticCheckpoint('INTERPRETER_API_START', {
    screen: 'interpreterApi',
    metadata: { endpoint: '/interpreters/immediate' },
  });

  let res: Response;
  try {
    res = await authedFetch(`${BASE_URL}/interpreters/immediate`);
  } catch (networkError) {
    await recordDiagnosticCheckpoint('INTERPRETER_ERROR', {
      screen: 'interpreterApi',
      error: networkError,
      metadata: { endpoint: '/interpreters/immediate', phase: 'network' },
    });
    throw networkError;
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as Record<string, unknown>);
    const msg = (body as { error?: string }).error;
    const err = new Error(msg ?? `Failed to fetch interpreters (HTTP ${res.status})`);
    await recordDiagnosticCheckpoint('INTERPRETER_ERROR', {
      screen: 'interpreterApi',
      error: err,
      status: String(res.status),
      metadata: { endpoint: '/interpreters/immediate' },
    });
    throw err;
  }

  const data = await res.json() as { interpreters: unknown };

  // ── Runtime validation — envelope must be an array ────────────────────────
  if (!Array.isArray(data.interpreters)) {
    const err = new Error(
      '[interpreterApi] Expected interpreters array from server but received: ' +
      typeof data.interpreters,
    );
    await recordDiagnosticCheckpoint('INTERPRETER_ERROR', {
      screen: 'interpreterApi',
      error: err,
      metadata: { endpoint: '/interpreters/immediate', phase: 'validation_envelope' },
    });
    throw err;
  }

  // ── Runtime validation — every item must have required id/fullName strings ─
  // All-or-nothing: a single invalid item indicates a schema mismatch and we
  // throw rather than silently serving partial/malformed data to the caller.
  const raw = data.interpreters as unknown[];
  let invalidCount = 0;
  for (const item of raw) {
    if (
      item === null ||
      typeof item !== 'object' ||
      typeof (item as Record<string, unknown>).id !== 'string' ||
      !(item as Record<string, unknown>).id ||
      typeof (item as Record<string, unknown>).fullName !== 'string' ||
      !(item as Record<string, unknown>).fullName
    ) {
      invalidCount++;
    }
  }

  if (invalidCount > 0) {
    const err = new Error(
      `[interpreterApi] ${invalidCount} of ${raw.length} interpreter item(s) are missing required fields (id, fullName). Refusing to use malformed data.`,
    );
    await recordDiagnosticCheckpoint('INTERPRETER_ERROR', {
      screen: 'interpreterApi',
      error: err,
      metadata: {
        endpoint: '/interpreters/immediate',
        phase: 'validation_items',
        invalidCount,
        totalCount: raw.length,
      },
    });
    throw err;
  }

  const list = raw as ImmediateInterpreter[];

  await recordDiagnosticCheckpoint('INTERPRETER_API_OK', {
    screen: 'interpreterApi',
    metadata: {
      endpoint: '/interpreters/immediate',
      count: list.length,
    },
  });

  await recordDiagnosticCheckpoint('INTERPRETER_DATA_VALID', {
    screen: 'interpreterApi',
    metadata: { count: list.length },
  });

  return list;
}
