/**
 * LiveCaptionsOverlay.tsx
 *
 * Translucent caption bar positioned over the bottom of the video grid.
 *
 * • Dev / Expo Go  → cycles through MOCK_CAPTIONS every ~4.6 s for visual testing.
 * • Native build   → TODO: listen to room.on(RoomEvent.TranscriptionReceived, handler)
 *                          and call showCaption({ speaker, text }) from that handler.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { MOCK_CAPTIONS } from '@/services/liveKitClient';

interface Caption {
  speaker: string;
  text:    string;
}

interface LiveCaptionsOverlayProps {
  visible: boolean;
  /**
   * Pass the LiveKit Room instance here in a native build.
   * Unused in Expo Go / web — mock captions run automatically.
   */
  room?: unknown;
}

const LINGER_MS = 4_000;

export function LiveCaptionsOverlay({ visible }: LiveCaptionsOverlayProps) {
  const [caption, setCaption] = useState<Caption | null>(null);
  const opacity   = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showCaption = (c: Caption) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setCaption(c);
    Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: false }).start();
    hideTimer.current = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 400, useNativeDriver: false }).start(
        () => setCaption(null)
      );
    }, LINGER_MS);
  };

  // ── Mock caption cycling (dev / Expo Go) ────────────────────────────────────
  // TODO (native build): replace this useEffect with a LiveKit listener:
  //   room.on(RoomEvent.TranscriptionReceived, (segments) => {
  //     const seg = segments[0];
  //     if (seg?.text) showCaption({ speaker: seg.participantName ?? 'Participant', text: seg.text });
  //   });
  useEffect(() => {
    if (!visible) return;
    let idx = 0;
    const tick = () => {
      showCaption(MOCK_CAPTIONS[idx % MOCK_CAPTIONS.length]);
      idx++;
    };
    tick();
    const interval = setInterval(tick, LINGER_MS + 600);
    return () => {
      clearInterval(interval);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [visible]);

  if (!visible || !caption) return null;

  return (
    <Animated.View style={[styles.container, { opacity }]}>
      <View style={styles.inner}>
        <Text style={styles.speaker} numberOfLines={1}>
          {caption.speaker}
        </Text>
        <Text style={styles.text}>{caption.text}</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom:   88,         // above the call bar
    left:     12,
    right:    12,
    zIndex:   20,
  },
  inner: {
    backgroundColor:   'rgba(15,23,42,0.88)',  // #0F172A @ 88 %
    borderRadius:       12,
    paddingHorizontal:  16,
    paddingVertical:    12,
    gap:                4,
  },
  speaker: {
    color:         '#008A44',  // brandGreen
    fontSize:      11,
    fontWeight:    '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  text: {
    color:      '#FFFFFF',
    fontSize:   15,
    lineHeight: 22,
  },
});
