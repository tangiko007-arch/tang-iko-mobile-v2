/**
 * diagnosticLogger.ts — TANG-DIAG-004
 *
 * Persistent diagnostic checkpoint logger backed by AsyncStorage.
 *
 * Public contract (required by spec):
 *   recordDiagnosticCheckpoint(checkpoint, context): Promise<void>
 *
 * Additional APIs for the call-diagnostics UI:
 *   initializeDiagnostics(): Promise<void>
 *   loadDiagnosticSessions(): Promise<DiagnosticStore>
 *   subscribeToDiagnostics(listener): () => void
 *   clearDiagnostics(): Promise<void>
 *   reportDiagnostics(): Promise<string>
 *
 * Storage limits:
 *   • At most 2 sessions kept (current + previous).
 *   • At most MAX_CHECKPOINTS_PER_SESSION checkpoints per session.
 *   • Serialized writes via a mutex queue to prevent races.
 *
 * Redaction:
 *   Bearer/JWT strings, long digit sequences (phone numbers), query-string
 *   secrets, and messages over MAX_MESSAGE_LEN are redacted/truncated.
 *   Metadata keys are restricted to an explicit allowlist; forbidden key
 *   patterns (token/secret/password/phone/name/identity/url/id) are dropped.
 *   We never persist tokens, phone numbers, media, names, or arbitrary objects.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

// ─── Constants ────────────────────────────────────────────────────────────────

const STORAGE_KEY                 = 'tangiko_diagnostics_v1';
const MAX_SESSIONS                = 2;
const MAX_CHECKPOINTS_PER_SESSION = 200;
const MAX_MESSAGE_LEN             = 256;
const MAX_METADATA_VALUE_LEN      = 128;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DiagnosticCheckpointRecord {
  timestamp:  string;           // ISO-8601
  checkpoint: string;
  screen:     string;
  callId?:    string;           // canonical UUID only
  callType?:  'audio' | 'video';
  status?:    string;
  error?:     string;           // safe stringified, redacted
  metadata?:  Record<string, string | number | boolean | null | undefined>;
}

export interface DiagnosticSession {
  sessionId:    string;
  startedAt:    string;
  endedAt?:     string;
  interrupted:  boolean;        // true if the previous process session ended without endSession
  checkpoints:  DiagnosticCheckpointRecord[];
}

export interface DiagnosticStore {
  sessions:                       DiagnosticSession[];    // [previous?, current]
  previousSessionInterrupted:     boolean;
  previousSessionFinalCheckpoint?: DiagnosticCheckpointRecord;
}

// ─── Metadata key allowlist ────────────────────────────────────────────────────
// Explicit safe primitive keys used by diagnostics. Any key NOT in this set is
// silently dropped. Keys that match a forbidden pattern are also dropped.

const METADATA_KEY_ALLOWLIST = new Set<string>([
  'phase',
  'endpoint',
  'count',
  'invalidCount',
  'validCount',
  'permission',
  'source',
  'reason',
  'liveKitAvailable',
  'fromOwner',
  'trackExists',
  'muted',
  'readyState',
  'hasVideo',
  'hasAudio',
  'audioOnly',
  'isHost',
  'participantCount',
  'remoteParticipantCount',
  'credentialsPresent',
  'prevState',
  'nextState',
  'deviceContactCount',
  'contactCount',
  'statusKind',
  'mismatch',
  'previousCheckpoint',
]);

// Forbidden key substrings — drop even if in allowlist (belt-and-suspenders)
const FORBIDDEN_KEY_PATTERNS = [
  'token', 'secret', 'password', 'phone', 'name', 'identity', 'url',
] as const;

function isKeyAllowed(key: string): boolean {
  if (!METADATA_KEY_ALLOWLIST.has(key)) return false;
  const lower = key.toLowerCase();
  for (const pat of FORBIDDEN_KEY_PATTERNS) {
    if (lower.includes(pat)) return false;
  }
  // Block identifier fields without also rejecting safe words such as
  // "invalidCount" and "validCount".
  if (/(^|_)(id|ids)($|_)/i.test(key) || /Ids?$/i.test(key)) return false;
  return true;
}

// ─── Redaction ────────────────────────────────────────────────────────────────

// Bearer/JWT-like auth tokens
const BEARER_PATTERN      = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
// JWT: three base64url segments separated by dots
const JWT_PATTERN         = /eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*/g;
// Long digit sequences (phone numbers, card numbers etc.) — 7+ consecutive digits
const LONG_DIGIT_PATTERN  = /\b\d{7,}\b/g;
// Query string secrets (key=value where key contains secret/token/key/password/auth)
const QUERY_SECRET_PATTERN = /([?&])((?:secret|token|key|password|auth|api_?key)[^=]*=)[^&]*/gi;

function redactString(value: string): string {
  return value
    .replace(BEARER_PATTERN,       '[REDACTED_TOKEN]')
    .replace(JWT_PATTERN,          '[REDACTED_JWT]')
    .replace(LONG_DIGIT_PATTERN,   '[REDACTED_DIGITS]')
    .replace(QUERY_SECRET_PATTERN, '$1$2[REDACTED]');
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) + '…' : value;
}

function classifyErrorMessage(message: string): string {
  const normalized = message.toLowerCase();

  if (normalized.includes('timed out') || normalized.includes('timeout')) {
    return 'timeout';
  }
  if (normalized.includes('permission') || normalized.includes('denied') || normalized.includes('not granted')) {
    return 'permission_denied';
  }
  if (
    normalized.includes('network') ||
    normalized.includes('fetch') ||
    normalized.includes('offline') ||
    normalized.includes('connection')
  ) {
    return 'network_or_connection_error';
  }
  if (
    normalized.includes('expected') ||
    normalized.includes('invalid') ||
    normalized.includes('malformed') ||
    normalized.includes('missing') ||
    normalized.includes('did not return')
  ) {
    return 'invalid_response';
  }
  if (normalized.includes('superseded')) return 'operation_superseded';
  if (
    normalized.includes('track') ||
    normalized.includes('camera') ||
    normalized.includes('microphone') ||
    normalized.includes('media') ||
    normalized.includes('audio') ||
    normalized.includes('video')
  ) {
    return 'media_error';
  }
  if (
    normalized.includes('unauthorized') ||
    normalized.includes('forbidden') ||
    normalized.includes('authentication')
  ) {
    return 'authentication_error';
  }
  if (normalized.includes('unavailable')) return 'unavailable';
  return 'unknown_error';
}

function safeStringifyError(err: unknown): string | undefined {
  if (err === undefined || err === null) return undefined;
  try {
    let name = 'Error';
    let message = '';
    let code: string | number | undefined;

    if (err instanceof Error) {
      name = err.name || 'Error';
      message = err.message;
    } else if (typeof err === 'string') {
      message = err;
    } else if (typeof err === 'object') {
      const obj = err as Record<string, unknown>;
      if (typeof obj['name'] === 'string' && /^[A-Za-z][A-Za-z0-9_ -]{0,31}$/.test(obj['name'])) {
        name = obj['name'];
      }
      if (typeof obj['message'] === 'string') message = obj['message'];
      if (typeof obj['code'] === 'string' || typeof obj['code'] === 'number') {
        code = obj['code'];
      }
    } else {
      message = String(err);
    }

    // Persist a category rather than an arbitrary raw message. This keeps the
    // report useful while preventing names or server-provided content from
    // leaking into diagnostics.
    const safeName = truncate(redactString(name), 32);
    const category = classifyErrorMessage(message);
    const safeCode =
      (typeof code === 'number' && Number.isFinite(code)) ||
      (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,32}$/.test(code))
        ? ` code=${String(code)}`
        : '';
    return truncate(`${safeName}: ${category}${safeCode}`, MAX_MESSAGE_LEN);
  } catch {
    return '[error serialization failed]';
  }
}

/**
 * sanitizeCallId — accepts only canonical UUIDs (8-4-4-4-12 hex pattern).
 * Returns undefined for anything that does not match exactly.
 */
function sanitizeCallId(callId?: string): string | undefined {
  if (!callId) return undefined;
  // Canonical UUID: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(callId)) {
    return callId.toLowerCase();
  }
  // Not a canonical UUID — omit entirely (do not persist)
  return undefined;
}

/**
 * sanitizeMetadata — keeps only keys from the explicit allowlist,
 * drops keys matching forbidden patterns, and sanitizes string values.
 */
function sanitizeMetadata(
  metadata?: Record<string, string | number | boolean | null | undefined>
): Record<string, string | number | boolean | null | undefined> | undefined {
  if (!metadata) return undefined;
  const out: Record<string, string | number | boolean | null | undefined> = {};
  for (const [k, v] of Object.entries(metadata)) {
    if (!isKeyAllowed(k)) continue;
    if (v === null || v === undefined || typeof v === 'boolean' || typeof v === 'number') {
      out[k] = v;
    } else if (typeof v === 'string') {
      out[k] = truncate(redactString(v), MAX_METADATA_VALUE_LEN);
    }
    // Non-primitive values are silently dropped
  }
  return Object.keys(out).length ? out : undefined;
}

// ─── Safe session-ID generation (no crypto.getRandomValues dependency) ────────

function safeSessionId(): string {
  const ts   = Date.now().toString(36);
  const r1   = Math.random().toString(36).substring(2, 11);
  const r2   = Math.random().toString(36).substring(2, 7);
  return `${ts}-${r1}-${r2}`;
}

// ─── Mutex queue for serialized writes ───────────────────────────────────────

type WriteTask = () => Promise<void>;
let _writeQueue: Promise<void> = Promise.resolve();

function enqueue(task: WriteTask): Promise<void> {
  const result = _writeQueue.then(task);
  // Keep the queue usable after a failure, but return the original result so
  // callers that gate native work on a START checkpoint receive the rejection.
  _writeQueue = result.catch((err) => {
    console.warn('[diagnosticLogger] write task failed:', err);
  });
  return result;
}

// ─── In-memory store ─────────────────────────────────────────────────────────

let _store: DiagnosticStore = {
  sessions:                   [],
  previousSessionInterrupted: false,
};
let _currentSessionId: string | null = null;
let _initialized                     = false;
let _initializationPromise: Promise<void> | null = null;

// Subscriber callbacks
type Listener = (store: DiagnosticStore) => void;
const _listeners = new Set<Listener>();

function notify(): void {
  const snapshot = _store;
  for (const l of _listeners) {
    try { l(snapshot); } catch { /* ignore listener errors */ }
  }
}

// ─── Persistence helpers ──────────────────────────────────────────────────────

async function loadFromStorage(): Promise<DiagnosticStore | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as DiagnosticStore;
  } catch (e) {
    console.warn('[diagnosticLogger] loadFromStorage failed:', e);
    throw e;
  }
}

async function saveToStorage(store: DiagnosticStore): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

// ─── Session management ───────────────────────────────────────────────────────

/**
 * initializeDiagnostics — call once after the first committed frame.
 * Detects an unfinished previous session and opens a new current session.
 * If the previous session was interrupted, appends PREVIOUS_SESSION_INTERRUPTED
 * as the first checkpoint of the new session (with the previous final checkpoint
 * name as metadata). Does NOT claim native causation.
 */
export function initializeDiagnostics(): Promise<void> {
  if (_initialized && _currentSessionId) return Promise.resolve();
  if (_initializationPromise) return _initializationPromise;

  const initialization = enqueue(async () => {
    const stored = await loadFromStorage();

    let prevInterrupted                                        = false;
    let prevFinalCheckpoint: DiagnosticCheckpointRecord | undefined;
    const kept: DiagnosticSession[]                           = [];

    if (stored && Array.isArray(stored.sessions)) {
      // Take the most recent session as "previous"
      const prev = stored.sessions[stored.sessions.length - 1];
      if (prev) {
        prevInterrupted = !prev.endedAt;
        if (prevInterrupted) {
          prev.interrupted = true;
          prev.endedAt     = new Date().toISOString();
        }
        const cps = prev.checkpoints ?? [];
        prevFinalCheckpoint = cps.length ? cps[cps.length - 1] : undefined;
        kept.push(prev);
      }
    }

    // New current session
    const sessionId       = safeSessionId();
    // Build the initial checkpoints for this session
    const initialCheckpoints: DiagnosticCheckpointRecord[] = [];

    if (prevInterrupted) {
      // Record interruption checkpoint — no native causation claimed
      const interruptRecord: DiagnosticCheckpointRecord = {
        timestamp:  new Date().toISOString(),
        checkpoint: 'PREVIOUS_SESSION_INTERRUPTED',
        screen:     '_layout',
        metadata:   prevFinalCheckpoint
          ? sanitizeMetadata({ previousCheckpoint: prevFinalCheckpoint.checkpoint })
          : undefined,
      };
      initialCheckpoints.push(interruptRecord);
    }

    const current: DiagnosticSession = {
      sessionId,
      startedAt:   new Date().toISOString(),
      interrupted: false,
      checkpoints: initialCheckpoints,
    };

    // Keep at most MAX_SESSIONS − 1 previous + 1 current
    const prevSessions = kept.slice(-(MAX_SESSIONS - 1));

    const nextStore: DiagnosticStore = {
      sessions:                       [...prevSessions, current],
      previousSessionInterrupted:     prevInterrupted,
      previousSessionFinalCheckpoint: prevFinalCheckpoint,
    };

    // The current session is not visible to callers until it is durable.
    // Required START checkpoints wait on this operation and reject if it fails.
    await saveToStorage(nextStore);
    _store = nextStore;
    _currentSessionId = sessionId;
    _initialized = true;
    notify();
  });

  _initializationPromise = initialization.catch((error) => {
    // A failed initialization must be retryable and must never leave an
    // in-memory session that lets a required START checkpoint falsely succeed.
    _initialized = false;
    _currentSessionId = null;
    _initializationPromise = null;
    throw error;
  });

  return _initializationPromise;
}

// ─── Public contract ──────────────────────────────────────────────────────────

/**
 * recordDiagnosticCheckpoint — core public API.
 * START checkpoints preceding native operations must be awaited.
 */
export async function recordDiagnosticCheckpoint(
  checkpoint: string,
  context: {
    screen:     string;
    callId?:    string;
    callType?:  'audio' | 'video';
    status?:    string;
    error?:     unknown;
    metadata?:  Record<string, string | number | boolean | null | undefined>;
  }
): Promise<void> {
  const requiresPersistence =
    checkpoint.endsWith('_START') ||
    checkpoint === 'VIDEO_CALL_PRESSED';

  if (!_initialized) {
    try {
      await initializeDiagnostics();
    } catch (error) {
      if (requiresPersistence) throw error;
      return;
    }
  }

  const write = enqueue(async () => {
    const sessionIdx = _store.sessions.findIndex(s => s.sessionId === _currentSessionId);
    if (sessionIdx === -1) {
      if (requiresPersistence) {
        throw new Error('Diagnostic storage has no durable active session');
      }
      return;
    }

    if (_store.sessions[sessionIdx].endedAt) {
      if (requiresPersistence) {
        throw new Error('Diagnostic storage session is closed');
      }
      return;
    }

    const record: DiagnosticCheckpointRecord = {
      timestamp:  new Date().toISOString(),
      checkpoint: truncate(redactString(checkpoint), 128),
      screen:     truncate(redactString(context.screen), 64),
      callId:     sanitizeCallId(context.callId),
      callType:   context.callType,
      status:     context.status
        ? truncate(redactString(context.status), 64)
        : undefined,
      error:    safeStringifyError(context.error),
      metadata: sanitizeMetadata(context.metadata),
    };

    const session    = _store.sessions[sessionIdx];
    const checkpoints = [...session.checkpoints, record];

    // Bound checkpoint count: keep only the latest MAX_CHECKPOINTS_PER_SESSION
    const bounded = checkpoints.length > MAX_CHECKPOINTS_PER_SESSION
      ? checkpoints.slice(-MAX_CHECKPOINTS_PER_SESSION)
      : checkpoints;

    const sessions = [..._store.sessions];
    sessions[sessionIdx] = { ...session, checkpoints: bounded };
    const nextStore = { ..._store, sessions };

    // Publish the in-memory checkpoint only after its durable write succeeds.
    // A failed required START therefore cannot appear later as if it had been
    // persisted before the native operation.
    await saveToStorage(nextStore);
    _store = nextStore;
    notify();
  });

  if (requiresPersistence) return write;
  return write.catch(() => {
    // Non-gating checkpoints are best effort. The queue already logs the
    // persistence failure, and callers should not receive unhandled rejections.
  });
}

// ─── Additional UI APIs ───────────────────────────────────────────────────────

/** Load persisted sessions from storage (does not mutate in-memory state). */
export async function loadDiagnosticSessions(): Promise<DiagnosticStore> {
  const stored = await loadFromStorage();
  if (stored) return stored;
  return _store;
}

/** Subscribe to in-memory store changes. Returns an unsubscribe function. */
export function subscribeToDiagnostics(listener: Listener): () => void {
  _listeners.add(listener);
  // Immediately call with current state
  try { listener(_store); } catch { /* ignore */ }
  return () => { _listeners.delete(listener); };
}

/** Clear all stored diagnostics and reset in-memory state. */
export async function clearDiagnostics(): Promise<void> {
  return enqueue(async () => {
    const sessionId   = safeSessionId();
    _currentSessionId = sessionId;

    const fresh: DiagnosticSession = {
      sessionId,
      startedAt:   new Date().toISOString(),
      interrupted: false,
      checkpoints: [],
    };

    _store = {
      sessions:                   [fresh],
      previousSessionInterrupted: false,
    };

    await AsyncStorage.removeItem(STORAGE_KEY);
    await saveToStorage(_store);
    notify();
  });
}

/** Build a human-readable diagnostic report string for sharing. */
export async function reportDiagnostics(buildInfo?: {
  version:      string;
  versionCode:  string;
  runtime:      string;
  buildProfile: string;
  buildMarker?: string;
}): Promise<string> {
  const store = _store;
  const lines: string[] = [];

  lines.push('=== Tang Ikô Diagnostic Report ===');
  lines.push(`Generated: ${new Date().toISOString()}`);

  if (buildInfo) {
    lines.push('');
    lines.push('--- Build Info ---');
    lines.push(`Version       : ${buildInfo.version}`);
    lines.push(`Version Code  : ${buildInfo.versionCode}`);
    lines.push(`Runtime       : ${buildInfo.runtime}`);
    lines.push(`Build Profile : ${buildInfo.buildProfile}`);
    if (buildInfo.buildMarker) {
      lines.push(`Build Marker  : ${buildInfo.buildMarker}`);
    }
  }

  lines.push('');

  for (let i = 0; i < store.sessions.length; i++) {
    const s     = store.sessions[i];
    const label = i === store.sessions.length - 1 ? 'CURRENT SESSION' : 'PREVIOUS SESSION';
    lines.push(`--- ${label} ---`);
    lines.push(`Session ID : ${s.sessionId}`);
    lines.push(`Started    : ${s.startedAt}`);
    if (s.endedAt)    lines.push(`Ended      : ${s.endedAt}`);
    if (s.interrupted) lines.push(`Status     : INTERRUPTED (previous process did not end cleanly)`);
    lines.push(`Checkpoints: ${s.checkpoints.length}`);
    lines.push('');

    for (const cp of s.checkpoints) {
      lines.push(`  [${cp.timestamp}] ${cp.checkpoint}`);
      lines.push(
        `    screen=${cp.screen}` +
        (cp.callId   ? ` callId=${cp.callId}`   : '') +
        (cp.callType ? ` type=${cp.callType}`   : '') +
        (cp.status   ? ` status=${cp.status}` : '')
      );
      if (cp.error)    lines.push(`    error: ${cp.error}`);
      if (cp.metadata) lines.push(`    meta: ${JSON.stringify(cp.metadata)}`);
    }
    lines.push('');
  }

  if (store.previousSessionInterrupted) {
    lines.push('NOTE: The previous process session was interrupted without a clean shutdown.');
    lines.push('This may indicate a crash or OS-forced termination. No native causation is implied.');
  }

  return lines.join('\n');
}
