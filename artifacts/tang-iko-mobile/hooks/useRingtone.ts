/**
 * hooks/useRingtone.ts
 *
 * Plays / stops the in-app ringtone using expo-av.
 *
 * Usage:
 *   const { play, stop } = useRingtone();
 *   // call play() when ringing starts, stop() when it ends.
 *
 * The hook respects the user's "Ringtone Sound" preference stored in
 * authStorage.  If the preference is false the sound is silenced but the
 * hook API is still fully callable (no-op).
 *
 * The WAV file loops continuously at full volume through the main speaker,
 * bypassing silent-mode on iOS so it behaves like a real ringtone.
 */

import { useCallback, useEffect, useRef } from 'react';
import { Audio } from 'expo-av';
import { getRingtoneSoundEnabled } from '@/services/authStorage';

// Resolved once at module level — require is synchronous in Metro bundler
// eslint-disable-next-line @typescript-eslint/no-require-imports
const RINGTONE_ASSET = require('../assets/sounds/ringtone.wav') as number;

export function useRingtone() {
  const soundRef   = useRef<Audio.Sound | null>(null);
  const playingRef = useRef(false);

  // ── Lazy-load the Audio.Sound object ──────────────────────────────────────
  const ensureLoaded = useCallback(async (): Promise<Audio.Sound | null> => {
    if (soundRef.current) return soundRef.current;
    try {
      const { sound } = await Audio.Sound.createAsync(
        RINGTONE_ASSET,
        { isLooping: true, shouldPlay: false, volume: 1.0 }
      );
      soundRef.current = sound;
      return sound;
    } catch (e) {
      console.warn('[useRingtone] createAsync failed:', e);
      return null;
    }
  }, []);

  // ── Public API: play ───────────────────────────────────────────────────────
  const play = useCallback(async () => {
    if (playingRef.current) return;

    // Honour the user's ringtone preference
    const enabled = await getRingtoneSoundEnabled();
    if (!enabled) return;

    const sound = await ensureLoaded();
    if (!sound) return;

    try {
      // Route through the main (loud) speaker and bypass silent-mode on iOS
      await Audio.setAudioModeAsync({
        playsInSilentModeIOS:    true,
        staysActiveInBackground: true,
        allowsRecordingIOS:      false,
      });
      await sound.setPositionAsync(0);
      await sound.playAsync();
      playingRef.current = true;
    } catch (e) {
      console.warn('[useRingtone] playAsync failed:', e);
    }
  }, [ensureLoaded]);

  // ── Public API: stop ───────────────────────────────────────────────────────
  const stop = useCallback(async () => {
    if (!playingRef.current) return;
    playingRef.current = false;
    try {
      await soundRef.current?.stopAsync();
    } catch {
      // Already stopped or unloaded — safe to ignore
    }
  }, []);

  // ── Cleanup on unmount ────────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      playingRef.current = false;
      soundRef.current?.unloadAsync().catch(() => {});
      soundRef.current = null;
    };
  }, []);

  return { play, stop };
}
