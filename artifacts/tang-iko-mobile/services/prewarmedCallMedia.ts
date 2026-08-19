import { PermissionsAndroid, Platform } from 'react-native';
import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  type LocalAudioTrack,
  type LocalVideoTrack,
} from 'livekit-client';

import { isLiveKitAvailable, SL_VIDEO_CONFIG } from '@/services/liveKitClient';
import type { CallType } from '@/services/callApi';
import { recordDiagnosticCheckpoint } from '@/services/diagnosticLogger';

export type PrewarmedMediaStatus = 'idle' | 'preparing' | 'ready' | 'error';
export type PrewarmedMediaOwner = 'entry' | 'room' | null;
export interface ReleasePrewarmedMediaOptions {
  /**
   * Room cleanup is the only path allowed to stop room-owned native tracks.
   * Entry screens omit this so route unmounts cannot tear down transferred media.
   */
  force?: boolean;
}

export interface PrewarmedCallMedia {
  callId: string | null;
  callType: CallType | null;
  owner: PrewarmedMediaOwner;
  status: PrewarmedMediaStatus;
  audioTrack: LocalAudioTrack | null;
  videoTrack: LocalVideoTrack | null;
  audioOnly: boolean;
  error: string | null;
}

type MediaListener = (snapshot: PrewarmedCallMedia) => void;

const EMPTY_MEDIA: PrewarmedCallMedia = {
  callId: null,
  callType: null,
  owner: null,
  status: 'idle',
  audioTrack: null,
  videoTrack: null,
  audioOnly: false,
  error: null,
};

let snapshot: PrewarmedCallMedia = { ...EMPTY_MEDIA };
let generation = 0;
let preparationPromise: Promise<PrewarmedCallMedia> | null = null;
const listeners = new Set<MediaListener>();

function notify(): void {
  const current = { ...snapshot };
  for (const listener of listeners) listener(current);
}

function stopTracks(media: PrewarmedCallMedia): void {
  try {
    media.videoTrack?.stop();
  } catch (error) {
    console.warn('[CallMedia] Failed to stop video track:', error);
  }
  try {
    media.audioTrack?.stop();
  } catch (error) {
    console.warn('[CallMedia] Failed to stop audio track:', error);
  }
}

function isTrackUsable(
  track: LocalAudioTrack | LocalVideoTrack | null,
): track is LocalAudioTrack | LocalVideoTrack {
  return Boolean(track && track.mediaStreamTrack?.readyState !== 'ended');
}

export function isPrewarmedMediaUsable(
  media: PrewarmedCallMedia,
  callType: CallType,
): boolean {
  if (media.status !== 'ready' || !isTrackUsable(media.audioTrack)) {
    // Emit MEDIA_TRACK_INVALID with safe metadata only (no IDs)
    void recordDiagnosticCheckpoint('MEDIA_TRACK_INVALID', {
      screen: 'prewarmedCallMedia',
      callId: media.callId ?? undefined,
      callType: media.callType ?? undefined,
      metadata: {
        readyState: media.audioTrack?.mediaStreamTrack?.readyState ?? 'none',
        hasAudio: Boolean(media.audioTrack),
        hasVideo: Boolean(media.videoTrack),
        audioOnly: media.audioOnly,
        reason: media.status !== 'ready' ? `status_${media.status}` : 'audio_track_not_usable',
      },
    });
    return false;
  }
  const videoUsable = callType !== 'video' || media.audioOnly || isTrackUsable(media.videoTrack);
  if (!videoUsable) {
    void recordDiagnosticCheckpoint('MEDIA_TRACK_INVALID', {
      screen: 'prewarmedCallMedia',
      callId: media.callId ?? undefined,
      callType: media.callType ?? undefined,
      metadata: {
        readyState: media.videoTrack?.mediaStreamTrack?.readyState ?? 'none',
        hasAudio: Boolean(media.audioTrack),
        hasVideo: Boolean(media.videoTrack),
        audioOnly: media.audioOnly,
        reason: 'video_track_not_usable',
      },
    });
  }
  return videoUsable;
}

async function requestMediaPermissions(callType: CallType): Promise<{ audioOnly: boolean }> {
  if (Platform.OS !== 'android') return { audioOnly: false };

  if (callType === 'video') {
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      PermissionsAndroid.PERMISSIONS.CAMERA,
    ]);
    const microphoneGranted =
      result[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED;
    if (!microphoneGranted) {
      throw new Error('Microphone access is required for calls.');
    }
    const cameraGranted =
      result[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED;
    return { audioOnly: !cameraGranted };
  }

  const microphone = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  );
  if (microphone !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Microphone access is required for calls.');
  }
  return { audioOnly: false };
}

function canReuse(callType: CallType, callId?: string): boolean {
  if (snapshot.callType !== callType) return false;
  const callMatches = callId
    ? snapshot.callId === null || snapshot.callId === callId
    : snapshot.callId === null;
  if (!callMatches) return false;
  if (snapshot.status === 'ready') {
    return isPrewarmedMediaUsable(snapshot, callType);
  }
  return snapshot.status === 'preparing' && preparationPromise !== null;
}

export function getPrewarmedCallMedia(): PrewarmedCallMedia {
  return { ...snapshot };
}

export function subscribeToPrewarmedCallMedia(listener: MediaListener): () => void {
  listeners.add(listener);
  listener({ ...snapshot });
  return () => listeners.delete(listener);
}

export function claimPrewarmedCallMedia(callId: string): void {
  if (!callId || snapshot.status === 'idle') return;
  if (snapshot.callId && snapshot.callId !== callId) {
    releasePrewarmedCallMedia();
    return;
  }
  snapshot = { ...snapshot, callId };
  notify();
}

export function transferPrewarmedCallMediaToRoom(callId: string): void {
  if (!callId) return;
  if (snapshot.callId && snapshot.callId !== callId) {
    releasePrewarmedCallMedia(undefined, { force: true });
  }
  const previousOwner = snapshot.owner ?? 'none';
  snapshot = { ...snapshot, callId, owner: 'room' };
  void recordDiagnosticCheckpoint('MEDIA_OWNER_TRANSFER_START', {
    screen: 'prewarmedCallMedia',
    callId,
    callType: snapshot.callType ?? undefined,
    metadata: { fromOwner: previousOwner },
  }).then(() => {
    return recordDiagnosticCheckpoint('MEDIA_OWNER_TRANSFER_OK', {
      screen: 'prewarmedCallMedia',
      callId,
      callType: snapshot.callType ?? undefined,
    });
  }).catch(() => {});
  notify();

  // Record that room is now the media owner
  void recordDiagnosticCheckpoint('MEDIA_OWNER_CALL_ROOM', {
    screen: 'prewarmedCallMedia',
    callId,
    callType: snapshot.callType ?? undefined,
  });
}

export function releasePrewarmedCallMedia(
  callId?: string,
  options: ReleasePrewarmedMediaOptions = {},
): void {
  if (callId && snapshot.callId && snapshot.callId !== callId) {
    void recordDiagnosticCheckpoint('MEDIA_RELEASE_SKIPPED_OWNER_MISMATCH', {
      screen: 'prewarmedCallMedia',
      callId,
      metadata: {
        currentCallId: snapshot.callId ?? 'none',
        requestedCallId: callId,
      },
    });
    return;
  }
  if (snapshot.owner === 'room' && !options.force) {
    void recordDiagnosticCheckpoint('MEDIA_RELEASE_SKIPPED_ROOM_OWNER', {
      screen: 'prewarmedCallMedia',
      callId: callId ?? snapshot.callId ?? undefined,
      callType: snapshot.callType ?? undefined,
      metadata: { requestedBy: 'entry_screen' },
    });
    return;
  }
  void recordDiagnosticCheckpoint('MEDIA_RELEASE_REQUEST', {
    screen: 'prewarmedCallMedia',
    callId: callId ?? snapshot.callId ?? undefined,
    callType: snapshot.callType ?? undefined,
    status: snapshot.status,
  });
  generation += 1;
  preparationPromise = null;
  stopTracks(snapshot);
  snapshot = { ...EMPTY_MEDIA };
  notify();
  void recordDiagnosticCheckpoint('MEDIA_RELEASE_EXECUTED', {
    screen: 'prewarmedCallMedia',
    callId: callId ?? undefined,
  });
}

export function prepareCallMedia(
  callType: CallType,
  callId?: string,
): Promise<PrewarmedCallMedia> {
  const requestedOwner: PrewarmedMediaOwner =
    snapshot.owner === 'room' && callId ? 'room' : 'entry';

  if (!isLiveKitAvailable()) {
    snapshot = {
      ...EMPTY_MEDIA,
      callId: callId ?? null,
      callType,
      owner: requestedOwner,
      status: 'ready',
    };
    notify();
    void recordDiagnosticCheckpoint('MEDIA_OWNER_ENTRY_SCREEN', {
      screen: 'prewarmedCallMedia',
      callId: callId ?? undefined,
      callType,
      metadata: { liveKitAvailable: false },
    });
    return Promise.resolve({ ...snapshot });
  }

  if (canReuse(callType, callId)) {
    if (callId && snapshot.callId === null) {
      snapshot = { ...snapshot, callId };
      notify();
    }
    if (snapshot.status === 'ready') return Promise.resolve({ ...snapshot });
    if (snapshot.status === 'preparing' && preparationPromise) return preparationPromise;
  }

  releasePrewarmedCallMedia(undefined, { force: true });
  const attempt = generation;
  snapshot = {
    ...EMPTY_MEDIA,
    callId: callId ?? null,
    callType,
    owner: requestedOwner,
    status: 'preparing',
  };
  notify();

  // Record entry-screen ownership
  void recordDiagnosticCheckpoint('MEDIA_OWNER_ENTRY_SCREEN', {
    screen: 'prewarmedCallMedia',
    callId: callId ?? undefined,
    callType,
  });

  preparationPromise = (async () => {
    let videoTrack: LocalVideoTrack | null = null;
    let audioTrack: LocalAudioTrack | null = null;

    try {
      // ── PREWARM_START — must be awaited before any native operation ──────
      await recordDiagnosticCheckpoint('PREWARM_START', {
        screen: 'prewarmedCallMedia',
        callId: callId ?? undefined,
        callType,
      });
      await recordDiagnosticCheckpoint('MEDIA_PREWARM_START', {
        screen: 'prewarmedCallMedia',
        callId: callId ?? undefined,
        callType,
      });

      const { audioOnly } = await requestMediaPermissions(callType);
      if (attempt !== generation) throw new Error('Media preparation superseded.');

      if (callType === 'video' && !audioOnly) {
        // ── CAMERA_TRACK_CREATE_START — awaited before native createLocalVideoTrack ──
        await recordDiagnosticCheckpoint('CAMERA_TRACK_CREATE_START', {
          screen: 'prewarmedCallMedia',
          callId: callId ?? undefined,
          callType,
        });
        videoTrack = await createLocalVideoTrack({
          facingMode: 'user',
          resolution: {
            width: SL_VIDEO_CONFIG.width,
            height: SL_VIDEO_CONFIG.height,
            frameRate: SL_VIDEO_CONFIG.frameRate,
          },
        });
        if (attempt !== generation) {
          videoTrack.stop();
          throw new Error('Media preparation superseded.');
        }
        await recordDiagnosticCheckpoint('CAMERA_TRACK_CREATE_OK', {
          screen: 'prewarmedCallMedia',
          callId: callId ?? undefined,
          callType,
          metadata: {
            trackExists: true,
            readyState: videoTrack.mediaStreamTrack?.readyState ?? 'unknown',
            muted: videoTrack.isMuted,
          },
        });
        await recordDiagnosticCheckpoint('MEDIA_PREWARM_CAM_OK', {
          screen: 'prewarmedCallMedia',
          callId: callId ?? undefined,
          callType,
          metadata: { trackExists: true },
        });
        snapshot = { ...snapshot, videoTrack, audioOnly };
        notify();
      } else if (callType === 'video' && audioOnly) {
        // Track invalid because camera permission was denied
        await recordDiagnosticCheckpoint('MEDIA_TRACK_INVALID', {
          screen: 'prewarmedCallMedia',
          callId: callId ?? undefined,
          callType,
          metadata: { reason: 'camera_permission_denied', audioOnly: true },
        });
      }

      // ── MIC_TRACK_CREATE_START — awaited before native createLocalAudioTrack ──
      await recordDiagnosticCheckpoint('MIC_TRACK_CREATE_START', {
        screen: 'prewarmedCallMedia',
        callId: callId ?? undefined,
        callType,
      });
      audioTrack = await createLocalAudioTrack();
      if (attempt !== generation) {
        videoTrack?.stop();
        audioTrack.stop();
        throw new Error('Media preparation superseded.');
      }
      await recordDiagnosticCheckpoint('MIC_TRACK_CREATE_OK', {
        screen: 'prewarmedCallMedia',
        callId: callId ?? undefined,
        callType,
        metadata: {
          trackExists: true,
          readyState: audioTrack.mediaStreamTrack?.readyState ?? 'unknown',
          muted: audioTrack.isMuted,
        },
      });
      await recordDiagnosticCheckpoint('MEDIA_PREWARM_MIC_OK', {
        screen: 'prewarmedCallMedia',
        callId: callId ?? undefined,
        callType,
        metadata: { trackExists: true },
      });

      snapshot = {
        ...snapshot,
        status: 'ready',
        videoTrack,
        audioTrack,
        audioOnly,
        error: null,
      };
      preparationPromise = null;
      notify();

      await recordDiagnosticCheckpoint('PREWARM_OK', {
        screen: 'prewarmedCallMedia',
        callId: callId ?? undefined,
        callType,
        metadata: {
          hasVideo: Boolean(videoTrack),
          hasAudio: Boolean(audioTrack),
          audioOnly,
        },
      });

      console.log(
        `[CallMedia] Ready callType=${callType} video=${Boolean(videoTrack)} audio=${Boolean(audioTrack)}`,
      );
      return { ...snapshot };
    } catch (error) {
      videoTrack?.stop();
      audioTrack?.stop();
      if (attempt !== generation) throw error;

      const message = error instanceof Error ? error.message : String(error);
      snapshot = {
        ...snapshot,
        status: 'error',
        audioTrack: null,
        videoTrack: null,
        error: message,
      };
      preparationPromise = null;
      notify();

      await recordDiagnosticCheckpoint('PREWARM_ERROR', {
        screen: 'prewarmedCallMedia',
        callId: callId ?? undefined,
        callType,
        error,
      });
      await recordDiagnosticCheckpoint('MEDIA_PREWARM_FAIL', {
        screen: 'prewarmedCallMedia',
        callId: callId ?? undefined,
        callType,
        error,
      });

      console.warn('[CallMedia] Preparation failed:', message);
      throw error;
    } finally {
      // Never let a rejected or superseded native preparation leave a stale
      // promise that future calls could incorrectly reuse.
      if (attempt === generation) {
        preparationPromise = null;
      }
    }
  })();

  return preparationPromise;
}

/**
 * Recreate invalidated tracks (called from call/room.tsx when tracks become
 * unusable between permission grant and publication).
 */
export async function recreateCallMedia(
  callType: CallType,
  callId: string,
): Promise<PrewarmedCallMedia> {
  await recordDiagnosticCheckpoint('MEDIA_RECREATE_START', {
    screen: 'prewarmedCallMedia',
    callId,
    callType,
  });
  releasePrewarmedCallMedia(callId, { force: true });
  transferPrewarmedCallMediaToRoom(callId);
  const result = await prepareCallMedia(callType, callId);
  await recordDiagnosticCheckpoint('MEDIA_RECREATE_OK', {
    screen: 'prewarmedCallMedia',
    callId,
    callType,
    metadata: {
      hasVideo: Boolean(result.videoTrack),
      hasAudio: Boolean(result.audioTrack),
    },
  });
  return result;
}
