import type { Room } from 'livekit-client';

const UNPUBLISH_TIMEOUT_MS = 900;
const DISCONNECT_TIMEOUT_MS = 1_800;

const teardownPromises = new WeakMap<Room, Promise<void>>();

async function settleCleanup(
  operation: Promise<unknown>,
  label: string,
  timeoutMs: number,
): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const guardedOperation = operation.catch((error) => {
    console.warn(`[LiveKitCleanup] ${label} failed:`, error);
  });
  const timedOut = new Promise<void>((resolve) => {
    timeout = setTimeout(() => {
      console.warn(`[LiveKitCleanup] ${label} timed out after ${timeoutMs}ms`);
      resolve();
    }, timeoutMs);
  });

  await Promise.race([guardedOperation, timedOut]);
  if (timeout) clearTimeout(timeout);
}

/**
 * Releases all native WebRTC resources owned by a room.
 *
 * Cleanup is idempotent per Room instance. Tracks are stopped synchronously
 * before any network-bound unpublish/disconnect work so camera and microphone
 * hardware cannot remain captured while a stalled signaling connection closes.
 */
export function teardownLiveKitRoom(room: Room, reason: string): Promise<void> {
  const existing = teardownPromises.get(room);
  if (existing) return existing;

  // Prevent teardown-triggered track/disconnect events from reaching React.
  room.removeAllListeners();

  const localTracks = Array.from(room.localParticipant.trackPublications.values())
    .map((publication) => publication.track)
    .filter((track): track is NonNullable<typeof track> => Boolean(track));

  for (const track of localTracks) {
    try {
      track.stop();
    } catch (error) {
      console.warn('[LiveKitCleanup] Failed to stop local track:', error);
    }
  }

  for (const participant of room.remoteParticipants.values()) {
    for (const publication of participant.trackPublications.values()) {
      try {
        publication.setSubscribed(false);
      } catch (error) {
        console.warn('[LiveKitCleanup] Failed to unsubscribe remote track:', error);
      }
      try {
        publication.track?.stop();
      } catch (error) {
        console.warn('[LiveKitCleanup] Failed to stop remote track:', error);
      }
    }
  }

  const teardown = (async () => {
    await Promise.all(
      localTracks.map((track) =>
        settleCleanup(
          room.localParticipant.unpublishTrack(track, false),
          `unpublish ${track.kind} track`,
          UNPUBLISH_TIMEOUT_MS,
        ),
      ),
    );
    await settleCleanup(
      room.disconnect(true),
      `disconnect room (${reason})`,
      DISCONNECT_TIMEOUT_MS,
    );
  })();

  teardownPromises.set(room, teardown);
  return teardown;
}