/**
 * services/transcriptApi.ts
 *
 * FIX-012 — client-side API service for transcript save / view / delete.
 *
 * All requests use authedFetch (bearer token, 401 refresh, session sign-out on
 * refresh failure) — no additional auth framework is introduced.
 *
 * Privacy: only FINAL transcription segments are ever sent to the server.
 *          No audio, no video, no interim/partial text.
 */

import { authedFetch } from "./apiClient";

// ── Input types (what the mobile sends) ──────────────────────────────────────

export interface TranscriptSegmentInput {
  /** Stable LiveKit segment ID — used by the server to deduplicate (§21). */
  segmentId: string;
  /** UUID of the speaking user, if the speaker could be identified. */
  speakerUserId?: string;
  /** Human-readable speaker name ("You", display name, or "Participant"). */
  speakerName: string;
  /** Finalised caption text. */
  text: string;
  /** ISO-8601 start timestamp of this segment. */
  startedAt?: string;
  /** ISO-8601 end timestamp of this segment. */
  endedAt?: string;
  /** Monotonically increasing counter assigned on the device for ordering. */
  sequenceNumber: number;
}

// ── Response types (what the server returns) ──────────────────────────────────

export interface SavedTranscript {
  id: string;
  callId: string;
  createdBy: string;
  createdAt: string;
  savedAt: string;
  callType?: string | null;
  callStartedAt?: string | null;
}

export interface SavedTranscriptSegment {
  id: string;
  transcriptId: string;
  callId: string;
  segmentId: string;
  speakerUserId: string | null;
  speakerName: string;
  text: string;
  startedAt: string | null;
  endedAt: string | null;
  sequenceNumber: number;
  createdAt: string;
}

export interface TranscriptWithSegments {
  transcript: SavedTranscript;
  segments: SavedTranscriptSegment[];
}

export interface TranscriptListItem {
  id: string;
  callId: string;
  createdBy: string;
  createdAt: string;
  savedAt: string;
  callType: string | null;
  callStartedAt: string | null;
  callEndedAt: string | null;
  previewText: string | null;
  participantNames: string[];
}

// ── API functions ─────────────────────────────────────────────────────────────

/**
 * Save a transcript for a call.
 * Must contain at least one final segment; backend rejects empty saves.
 * Only call participants may save; backend verifies membership.
 */
export async function saveTranscript(
  callId: string,
  segments: TranscriptSegmentInput[]
): Promise<SavedTranscript> {
  const res = await authedFetch(`/calls/${callId}/transcript`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ segments }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as Record<string, unknown>;
    throw new Error(String(err["error"] ?? `Save failed (${res.status})`));
  }
  const data = await res.json() as { transcript: SavedTranscript };
  return data.transcript;
}

/**
 * Fetch the saved transcript (with segments) for a call.
 * Only participants in the call may access it.
 */
export async function getTranscript(callId: string): Promise<TranscriptWithSegments> {
  const res = await authedFetch(`/calls/${callId}/transcript`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as Record<string, unknown>;
    throw new Error(String(err["error"] ?? `Not found (${res.status})`));
  }
  return res.json() as Promise<TranscriptWithSegments>;
}

/**
 * List all transcripts the authenticated user has access to (newest first).
 */
export async function getTranscripts(): Promise<TranscriptListItem[]> {
  const res = await authedFetch("/transcripts");
  if (!res.ok) {
    throw new Error(`Failed to load transcripts (${res.status})`);
  }
  const data = await res.json() as { transcripts: TranscriptListItem[] };
  return data.transcripts;
}

/**
 * Permanently delete a transcript. Only the user who saved it may delete it.
 * Segments are removed automatically via database cascade.
 */
export async function deleteTranscript(id: string): Promise<void> {
  const res = await authedFetch(`/transcripts/${id}`, { method: "DELETE" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as Record<string, unknown>;
    throw new Error(String(err["error"] ?? `Delete failed (${res.status})`));
  }
}
