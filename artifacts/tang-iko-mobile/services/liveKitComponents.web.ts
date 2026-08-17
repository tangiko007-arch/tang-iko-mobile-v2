/**
 * liveKitComponents.web.ts
 *
 * Metro resolves this file for the Expo Web / Replit preview bundle.
 * Provides no-op stubs so that any import of liveKitComponents compiles
 * and evaluates on web without touching @livekit/react-native.
 *
 * These stubs are never rendered or called on web because:
 *  - isLiveKitAvailable() returns false on web → the native LiveKit
 *    code paths in room.tsx are never reached.
 *  - VideoView usage is always inside `videoTrack ? <VideoView /> : fallback`
 *    and videoTrack is always undefined on web.
 */

import React from 'react';
import { View } from 'react-native';

// Renders nothing — only reachable on native where the real VideoView is used.
export const VideoView = (_props: Record<string, unknown>): React.ReactElement =>
  React.createElement(View, null);

// No-op audio session manager for web.
// All methods are stubs — isLiveKitAvailable() returns false on web so these
// are never called in production, but tsc expects the same shape as native.
export const AudioSession = {
  startAudioSession:   async (): Promise<void> => {},
  stopAudioSession:    async (): Promise<void> => {},
  configureAudio:      async (_config: unknown): Promise<void> => {},
  getAudioOutputs:     async (): Promise<string[]> => [],
  selectAudioOutput:   async (_deviceId: string): Promise<void> => {},
  showAudioRoutePicker: async (): Promise<void> => {},
};
