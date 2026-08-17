/**
 * services/avatarStorage.ts
 *
 * GCS-backed avatar upload and cleanup for Tang Ikô.
 *
 * Storage path:  avatars/<userId>/<uuid>.<ext>
 * Public URL:    https://storage.googleapis.com/<bucketId>/avatars/<userId>/<uuid>.<ext>
 *
 * Objects are made public-read immediately after upload so that the
 * React Native Image component can display them without auth headers.
 *
 * Old avatar cleanup is always non-fatal — a stale orphaned object is
 * acceptable; a broken user profile is not.
 */

import { Storage }      from '@google-cloud/storage';
import { randomUUID }   from 'crypto';

// ── GCS client — Replit sidecar authentication (no manual credentials) ────────

const REPLIT_SIDECAR = 'http://127.0.0.1:1106';

const gcsClient = new Storage({
  credentials: {
    audience:            'replit',
    subject_token_type:  'access_token',
    token_url:           `${REPLIT_SIDECAR}/token`,
    type:                'external_account',
    credential_source: {
      url:    `${REPLIT_SIDECAR}/credential`,
      format: { type: 'json', subject_token_field_name: 'access_token' },
    },
    universe_domain: 'googleapis.com',
  },
  projectId: '',
} as any);

// ── Helpers ───────────────────────────────────────────────────────────────────

function getBucketId(): string {
  const id = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
  if (!id) throw new Error('DEFAULT_OBJECT_STORAGE_BUCKET_ID is not set — provision object storage first');
  return id;
}

/** Extension string from MIME type. Always one of jpg/png/webp. */
function ext(mimeType: string): string {
  if (mimeType === 'image/png')  return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg'; // image/jpeg default
}

/** The GCS URL prefix that identifies an object owned by this app. */
function gcsPrefix(bucketId: string): string {
  return `https://storage.googleapis.com/${bucketId}/avatars/`;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Upload an avatar image buffer to GCS.
 *
 * 1. Streams the buffer to `avatars/<userId>/<uuid>.<ext>` in the provisioned bucket.
 * 2. Makes the object publicly readable (for Image component display without auth).
 * 3. Returns the stable public GCS URL.
 *
 * Throws on upload failure — the caller must not update the DB in that case.
 */
export async function uploadAvatarToStorage(
  userId:   string,
  buffer:   Buffer,
  mimeType: string,
): Promise<string> {
  const bucketId   = getBucketId();
  const objectName = `avatars/${userId}/${randomUUID()}.${ext(mimeType)}`;

  const bucket = gcsClient.bucket(bucketId);
  const file   = bucket.file(objectName);

  // Upload the buffer (non-resumable for small files)
  await file.save(buffer, {
    metadata:  { contentType: mimeType },
    resumable: false,
  });

  // Make the object public-read so mobile Image component can display it directly
  await file.makePublic();

  const publicUrl = `https://storage.googleapis.com/${bucketId}/${objectName}`;
  console.log('[avatar] uploaded:', objectName, `(${buffer.length} bytes)`);
  return publicUrl;
}

/**
 * Delete an old avatar from GCS — but ONLY if it is a URL owned by this app.
 *
 * Safe to call with any value of `avatarUrl`:
 *   - base64 data URLs   → skipped
 *   - external URLs      → skipped
 *   - unknown paths      → skipped
 *   - GCS URLs we own    → deleted
 *
 * Always non-fatal: logs on failure, never throws.
 */
export async function deleteAvatarIfOwned(avatarUrl: string | null | undefined): Promise<void> {
  if (!avatarUrl) return;
  if (avatarUrl.startsWith('data:')) return;          // legacy base64
  if (!avatarUrl.startsWith('https://storage.googleapis.com/')) return;

  let bucketId: string;
  try { bucketId = getBucketId(); } catch { return; }

  if (!avatarUrl.startsWith(gcsPrefix(bucketId))) return; // different bucket / path

  // Extract `avatars/<userId>/<filename>` from the full URL
  const objectName = avatarUrl.slice(`https://storage.googleapis.com/${bucketId}/`.length);

  try {
    await gcsClient.bucket(bucketId).file(objectName).delete();
    console.log('[avatar] deleted old object:', objectName);
  } catch (err) {
    console.warn('[avatar] cleanup failed (non-fatal):', objectName, (err as Error).message);
  }
}
