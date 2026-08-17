/**
 * LiveCaptionsOverlay.tsx — FIX-011
 *
 * Real-time caption bar displayed over the video grid.
 *
 * Native build (room prop provided):
 *   Listens to RoomEvent.TranscriptionReceived events published by the
 *   TangIKO Transcription Agent (artifacts/transcription-agent).
 *   Each segment includes speaker attribution and a `final` flag.
 *   • Interim (final=false) — text updates in-place without fading out.
 *   • Final   (final=true)  — text lingers then fades out after LINGER_MS.
 *   • Failure (no segments) — shows "Captions unavailable" after TIMEOUT_MS.
 *
 * Expo Go / web (room is null):
 *   Cycles through MOCK_CAPTIONS for visual preview only.
 *   MOCK_CAPTIONS are NEVER shown in production native builds.
 *
 * Speaker attribution:
 *   • participant.identity === myUserId  → "You"
 *   • participant.name                   → display name
 *   • participant.identity               → UUID fallback (raw only if no name)
 *
 * Privacy: captions exist only in component state while visible.
 * No transcripts are stored, logged, or persisted.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { RoomEvent } from 'livekit-client';
import type { Room, Participant, TranscriptionSegment } from 'livekit-client';
import { isLiveKitAvailable, MOCK_CAPTIONS } from '@/services/liveKitClient';

// ─── Types ────────────────────────────────────────────────────────────────────

interface CaptionLine {
  id:      string;
  speaker: string;
  text:    string;
  final:   boolean;
}

// ─── Constants ────────────────────────────────────────────────────────────────

/** How long a final caption lingers before fading out. */
const LINGER_MS = 4_500;

/** If no caption arrives within this window, show "unavailable" notice. */
const UNAVAILABLE_TIMEOUT_MS = 12_000;

// ─── Component ────────────────────────────────────────────────────────────────

interface Props {
  /** Show / hide the overlay (CC toggle). */
  visible:   boolean;
  /** Live Room object from livekit-client. null in Expo Go / web. */
  room:      Room | null;
  /** Current user's LiveKit identity (userId UUID). Used for "You" label. */
  myUserId?: string;
}

export function LiveCaptionsOverlay({ visible, room, myUserId }: Props) {
  const [caption,     setCaption]     = useState<CaptionLine | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const opacity        = useRef(new Animated.Value(0)).current;
  const hideTimer      = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unavailTimer   = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Tracks the most-recently displayed partial segment ID so we can replace it
  const currentIdRef   = useRef<string | null>(null);

  // ── Caption display helpers ────────────────────────────────────────────────

  const showCaption = useCallback((line: CaptionLine) => {
    setUnavailable(false);

    // Cancel any pending fade-out
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }

    currentIdRef.current = line.id;
    setCaption(line);
    Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: false }).start();

    // Only schedule fade-out once the segment is final
    if (line.final) {
      hideTimer.current = setTimeout(() => {
        Animated.timing(opacity, { toValue: 0, duration: 400, useNativeDriver: false }).start(() => {
          setCaption(null);
          currentIdRef.current = null;
        });
      }, LINGER_MS);
    }
  }, [opacity]);

  const clearCaption = useCallback(() => {
    if (hideTimer.current)    { clearTimeout(hideTimer.current);    hideTimer.current    = null; }
    if (unavailTimer.current) { clearTimeout(unavailTimer.current); unavailTimer.current = null; }
    Animated.timing(opacity, { toValue: 0, duration: 0, useNativeDriver: false }).start();
    setCaption(null);
    setUnavailable(false);
    currentIdRef.current = null;
  }, [opacity]);

  // ── Real transcription (native build with live Room) ──────────────────────

  useEffect(() => {
    if (!visible || !room || !isLiveKitAvailable()) return;

    // Reset unavailable state
    setUnavailable(false);

    // Start timeout: if no caption arrives soon, surface the notice
    unavailTimer.current = setTimeout(() => {
      if (!caption) setUnavailable(true);
    }, UNAVAILABLE_TIMEOUT_MS);

    const handler = (
      segments:    TranscriptionSegment[],
      participant?: Participant,
    ) => {
      // Cancel the unavailability timer on first caption
      if (unavailTimer.current) {
        clearTimeout(unavailTimer.current);
        unavailTimer.current = null;
      }
      setUnavailable(false);

      for (const seg of segments) {
        const text = seg.text?.trim();
        if (!text) continue;

        // Speaker attribution
        let speaker: string;
        if (!participant) {
          speaker = 'Participant';
        } else if (participant.identity === myUserId) {
          speaker = 'You';
        } else {
          speaker = participant.name || participant.identity;
        }

        showCaption({
          id:    seg.id,
          speaker,
          text,
          final: seg.final,
        });
      }
    };

    room.on(RoomEvent.TranscriptionReceived, handler);

    return () => {
      room.off(RoomEvent.TranscriptionReceived, handler);
      if (unavailTimer.current) { clearTimeout(unavailTimer.current); unavailTimer.current = null; }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, room, myUserId]);

  // ── Mock caption cycling (Expo Go / web preview ONLY) ──────────────────────
  // These NEVER run in a real native build where isLiveKitAvailable() is true.

  useEffect(() => {
    if (!visible || isLiveKitAvailable()) return;

    let idx = 0;
    const tick = () => {
      const mock = MOCK_CAPTIONS[idx % MOCK_CAPTIONS.length];
      showCaption({ id: `mock-${idx}`, speaker: mock.speaker, text: mock.text, final: true });
      idx++;
    };
    tick();
    const interval = setInterval(tick, LINGER_MS + 600);
    return () => clearInterval(interval);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // ── Clear all state when overlay is hidden ────────────────────────────────

  useEffect(() => {
    if (!visible) clearCaption();
  }, [visible, clearCaption]);

  // ── Render ────────────────────────────────────────────────────────────────

  if (!visible) return null;

  // Captions unavailable notice (shown when STT service hasn't sent anything)
  if (unavailable && !caption) {
    return (
      <View style={styles.container}>
        <View style={styles.inner}>
          <Text style={styles.unavailableText}>Captions unavailable</Text>
        </View>
      </View>
    );
  }

  if (!caption) return null;

  return (
    <Animated.View style={[styles.container, { opacity }]}>
      {/* accessibilityLiveRegion="polite" only fires for final captions;
          partial-segment updates stay silent so TalkBack does not interrupt. */}
      <View
        style={styles.inner}
        accessibilityLiveRegion={caption.final ? 'polite' : 'none'}
        accessibilityLabel={caption.final ? `${caption.speaker}: ${caption.text}` : undefined}
      >
        <Text style={styles.speaker} numberOfLines={1} accessibilityRole="text">
          {caption.speaker}
        </Text>
        <Text style={styles.text} accessibilityRole="text">
          {caption.text}
        </Text>
        {!caption.final && (
          <View style={styles.partialDot} accessible={false} />
        )}
      </View>
    </Animated.View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom:   88,    // above the call bar (88 = callBar height approximation)
    left:     12,
    right:    12,
    zIndex:   20,
  },
  inner: {
    backgroundColor:   'rgba(15,23,42,0.90)',   // #0F172A @ 90%
    borderRadius:       12,
    paddingHorizontal:  16,
    paddingVertical:    12,
    gap:                4,
  },
  speaker: {
    color:         '#008A44',   // brandGreen — high contrast on dark bg
    fontSize:      11,
    fontWeight:    '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  text: {
    color:      '#FFFFFF',
    fontSize:   16,
    lineHeight: 23,
    fontWeight: '500',
  },
  // Small pulsing indicator for interim (non-final) segments
  partialDot: {
    width:           6,
    height:          6,
    borderRadius:    3,
    backgroundColor: '#F59E0B',   // amber
    alignSelf:       'flex-end',
    marginTop:       2,
  },
  unavailableText: {
    color:      '#64748B',
    fontSize:   13,
    fontStyle:  'italic',
    textAlign:  'center',
  },
});
