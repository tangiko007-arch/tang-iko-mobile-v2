import { PermissionsAndroid, Platform } from 'react-native';
import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  type LocalAudioTrack,
  type LocalVideoTrack,
} from 'livekit-client';

import { isLiveKitAvailable, SL_VIDEO_CONFIG } from '@/services/liveKitClient';
import type { CallType } from '@/services/callApi';

export type PrewarmedMediaStatus = 'idle' | 'preparing' | 'ready' | 'error';
export type PrewarmedMediaOwner = 'entry' | 'room' | null;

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
  if (media.status !== 'ready' || !isTrackUsable(media.audioTrack)) return false;
  return callType !== 'video' || media.audioOnly || isTrackUsable(media.videoTrack);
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
    releasePrewarmedCallMedia();
  }
  snapshot = { ...snapshot, callId, owner: 'room' };
  notify();
}

export function releasePrewarmedCallMedia(callId?: string): void {
  if (callId && snapshot.callId && snapshot.callId !== callId) return;
  generation += 1;
  preparationPromise = null;
  stopTracks(snapshot);
  snapshot = { ...EMPTY_MEDIA };
  notify();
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

  releasePrewarmedCallMedia();
  const attempt = generation;
  snapshot = {
    ...EMPTY_MEDIA,
    callId: callId ?? null,
    callType,
    owner: requestedOwner,
    status: 'preparing',
  };
  notify();

  preparationPromise = (async () => {
    let videoTrack: LocalVideoTrack | null = null;
    let audioTrack: LocalAudioTrack | null = null;

    try {
      const { audioOnly } = await requestMediaPermissions(callType);
      if (attempt !== generation) throw new Error('Media preparation superseded.');

      if (callType === 'video' && !audioOnly) {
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
        snapshot = { ...snapshot, videoTrack, audioOnly };
        notify();
      }

      audioTrack = await createLocalAudioTrack();
      if (attempt !== generation) {
        videoTrack?.stop();
        audioTrack.stop();
        throw new Error('Media preparation superseded.');
      }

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
      console.warn('[CallMedia] Preparation failed:', message);
      throw error;
    }
  })();

  return preparationPromise;
}