/**
 * app/call/room.tsx
 *
 * Multi-party LiveKit video call room.
 *
 * Runtime behaviour
 * ─────────────────
 * • Expo Go / web  → full UI preview with mock participants and live captions.
 * • Native build   → TODO: swap the mock connection block for real LiveKit code.
 *                          Search for "TODO (native build)" comments below.
 *
 * Params (from the dashboard):
 *   roomName · category · participantName
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Dimensions,
  PanResponder,
  Platform,
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useAuth } from '@/context/AuthContext';
import { LiveCaptionsOverlay } from '@/components/LiveCaptionsOverlay';
import { CallNotepadModal } from '@/components/CallNotepadModal';
import {
  MOCK_PARTICIPANTS,
  SL_VIDEO_CONFIG,
  fetchCallToken,
  isLiveKitAvailable,
} from '@/services/liveKitClient';

const { width: SW, height: SH } = Dimensions.get('window');

// ─── Colours ──────────────────────────────────────────────────────────────────

const ROLE_COLORS: Record<string, string> = {
  deaf_user:    '#008A44',
  interpreter:  '#F36F21',
  doctor_nurse: '#3B82F6',
  family_member:'#8B5CF6',
  hearing_user: '#14B8A6',
};

// ─── Types ────────────────────────────────────────────────────────────────────

interface Participant {
  sid:             string;
  identity:        string;
  name:            string;
  role:            string;
  isSpeaking:      boolean;
  isCameraEnabled: boolean;
  isMicEnabled:    boolean;
}

// ─── Participant tile ─────────────────────────────────────────────────────────

function ParticipantTile({
  participant,
  style,
}: {
  participant: Participant;
  style?: object;
}) {
  const accent  = ROLE_COLORS[participant.role] ?? '#64748B';
  const initial = participant.name.charAt(0).toUpperCase();

  return (
    <View
      style={[
        styles.tile,
        {
          borderColor: participant.isSpeaking ? accent : '#1E3A5A',
          borderWidth: participant.isSpeaking ? 2 : 1,
        },
        style,
      ]}
    >
      {/* TODO (native build): render <VideoTrack trackRef={…} /> here */}
      <View style={[styles.tileAvatar, { backgroundColor: accent }]}>
        <Text style={styles.tileAvatarText}>{initial}</Text>
      </View>

      <View style={styles.tileMeta}>
        <Text style={styles.tileName} numberOfLines={1}>{participant.name}</Text>
        <View style={styles.tileIcons}>
          {!participant.isMicEnabled    && <Feather name="mic-off"   size={11} color="#E63946" />}
          {!participant.isCameraEnabled && <Feather name="video-off" size={11} color="#E63946" />}
          {participant.isSpeaking       && <View style={[styles.speakingDot, { backgroundColor: accent }]} />}
        </View>
      </View>
    </View>
  );
}

// ─── Draggable PiP self-view ──────────────────────────────────────────────────

function PipSelfView({ name }: { name: string }) {
  const pan = useRef(new Animated.ValueXY({ x: SW - 110, y: 60 })).current;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        pan.setOffset({ x: (pan.x as any)._value, y: (pan.y as any)._value });
        pan.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove:   Animated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false }),
      onPanResponderRelease: () => pan.flattenOffset(),
    })
  ).current;

  return (
    <Animated.View
      style={[styles.pip, { transform: [{ translateX: pan.x }, { translateY: pan.y }] }]}
      {...panResponder.panHandlers}
    >
      {/* TODO (native build): render local camera track inside pipAvatar */}
      <View style={[styles.pipAvatar, { backgroundColor: '#008A44' }]}>
        <Text style={styles.pipAvatarText}>{name.charAt(0).toUpperCase()}</Text>
      </View>
      <View style={styles.pipLabel}>
        <Text style={styles.pipName}>You</Text>
        <Feather name="move" size={9} color="rgba(255,255,255,0.5)" />
      </View>
    </Animated.View>
  );
}

// ─── Participant grid ─────────────────────────────────────────────────────────

function ParticipantGrid({ participants }: { participants: Participant[] }) {
  const n = participants.length;

  if (n === 0) {
    return (
      <View style={styles.emptyGrid}>
        <Feather name="users" size={36} color="#2D3F55" />
        <Text style={styles.emptyGridText}>Waiting for participants…</Text>
      </View>
    );
  }
  if (n === 1) return <ParticipantTile participant={participants[0]} style={styles.tileFullScreen} />;
  if (n === 2) {
    return (
      <View style={styles.gridTwo}>
        {participants.map((p) => <ParticipantTile key={p.sid} participant={p} style={styles.tileHalf} />)}
      </View>
    );
  }
  if (n === 3) {
    return (
      <View style={styles.gridThree}>
        <View style={styles.gridThreeTop}>
          {participants.slice(0, 2).map((p) => <ParticipantTile key={p.sid} participant={p} style={styles.tileThirdTop} />)}
        </View>
        <ParticipantTile participant={participants[2]} style={styles.tileThirdBottom} />
      </View>
    );
  }
  // 4 +: 2 × 2 grid
  return (
    <View style={styles.gridFour}>
      {participants.slice(0, 4).map((p) => <ParticipantTile key={p.sid} participant={p} style={styles.tileQuarter} />)}
    </View>
  );
}

// ─── Call bar button ──────────────────────────────────────────────────────────

function CallBarBtn({
  icon, label, onPress, active = false, danger = false, accent,
  accessibilityLabel, accessibilityHint,
}: {
  icon:                React.ComponentProps<typeof Feather>['name'];
  label:               string;
  onPress:             () => void;
  active?:             boolean;
  danger?:             boolean;
  accent?:             string;
  accessibilityLabel?: string;
  accessibilityHint?:  string;
}) {
  const bg        = danger ? '#E63946' : active ? (accent ?? '#334155') : '#1E293B';
  const iconColor = danger || active ? '#FFFFFF' : '#94A3B8';

  return (
    <Pressable
      onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); onPress(); }}
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.callBarBtn, { backgroundColor: bg, opacity: pressed ? 0.8 : 1 }]}
    >
      <Feather name={icon} size={20} color={iconColor} />
      <Text style={[styles.callBarLabel, { color: iconColor }]}>{label}</Text>
    </Pressable>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function CallRoomScreen() {
  const router     = useRouter();
  const { session } = useAuth();
  const safeInsets  = useSafeAreaInsets();

  const params = useLocalSearchParams<{
    roomName:        string;
    category:        string;
    participantName: string;
  }>();

  const roomName        = params.roomName        ?? 'tangiko_room';
  const participantName = params.participantName ?? session?.user.fullName ?? 'You';

  const topPad    = Platform.OS === 'web' ? 24 : safeInsets.top;
  const bottomPad = Platform.OS === 'web' ? 16 : safeInsets.bottom;

  const [connected,   setConnected]   = useState(false);
  const [muted,       setMuted]       = useState(false);
  const [videoOff,    setVideoOff]    = useState(false);
  const [captions,    setCaptions]    = useState(true);
  const [notepadOpen, setNotepadOpen] = useState(false);
  const [duration,    setDuration]    = useState(0);
  const [participants, setParticipants] = useState<Participant[]>([]);

  // Duration timer
  useEffect(() => {
    const id = setInterval(() => setDuration((d) => d + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // Connect / mock connection
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Fetches a real token when LIVEKIT_API_KEY is set; returns a dev stub otherwise.
        await fetchCallToken({
          roomName,
          participantIdentity: session?.user.id ?? 'user',
          participantName,
        });

        if (cancelled) return;

        if (isLiveKitAvailable()) {
          // ── TODO (native build) ────────────────────────────────────────────
          // import { Room, RoomEvent } from '@livekit/react-native';
          //
          // const room = new Room({
          //   adaptiveStream: true,
          //   dynacast: true,
          //   videoCaptureDefaults: {
          //     facingMode: 'user',
          //     resolution: {
          //       width:     SL_VIDEO_CONFIG.width,
          //       height:    SL_VIDEO_CONFIG.height,
          //       frameRate: SL_VIDEO_CONFIG.frameRate,
          //     },
          //   },
          // });
          // room.on(RoomEvent.ParticipantConnected, syncParticipants);
          // room.on(RoomEvent.ParticipantDisconnected, syncParticipants);
          // await room.connect(wsUrl, token, { autoSubscribe: true });
          // setConnected(true);
          // ──────────────────────────────────────────────────────────────────
        } else {
          // Expo Go / web: use mock participants
          await new Promise((r) => setTimeout(r, 800));
          if (!cancelled) {
            setParticipants(MOCK_PARTICIPANTS.map((p) => ({ ...p })));
            setConnected(true);
          }
        }
      } catch (err) {
        if (!cancelled) {
          Alert.alert('Connection failed', String(err), [
            { text: 'Leave', onPress: () => router.back() },
          ]);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Control handlers ──────────────────────────────────────────────────────
  const toggleMute  = () => setMuted((m) => !m);
  const toggleVideo = () => setVideoOff((v) => !v);

  const switchCamera = () => {
    // TODO (native build): room.localParticipant.switchActiveDevice('videoinput');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const endCall = () => {
    Alert.alert('End call', 'Leave this call?', [
      { text: 'Stay', style: 'cancel' },
      {
        text: 'End call',
        style: 'destructive',
        onPress: () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          // TODO (native build): room.disconnect();
          router.back();
        },
      },
    ]);
  };

  const mm = String(Math.floor(duration / 60)).padStart(2, '0');
  const ss = String(duration % 60).padStart(2, '0');

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0F172A" />

      {/* Video grid */}
      <View style={StyleSheet.absoluteFill}>
        <ParticipantGrid participants={participants} />
      </View>

      {/* Draggable PiP */}
      <PipSelfView name={participantName} />

      {/* Live captions */}
      <LiveCaptionsOverlay visible={captions && connected} />

      {/* Top HUD */}
      <SafeAreaView style={[styles.topHud, { paddingTop: topPad }]}>
        <View style={styles.topHudInner}>
          <View style={styles.roomInfo}>
            <View style={[styles.connBadge, { backgroundColor: connected ? '#008A4433' : '#F59E0B33' }]}>
              <View style={[styles.connDot, { backgroundColor: connected ? '#008A44' : '#F59E0B' }]} />
              <Text style={[styles.connText, { color: connected ? '#008A44' : '#F59E0B' }]}>
                {connected ? 'Live' : 'Connecting…'}
              </Text>
            </View>
            <Text style={styles.timer}>{mm}:{ss}</Text>
          </View>
          <View style={styles.hudRight}>
            <Text style={styles.participantCount}>{participants.length + 1} participants</Text>
            <Pressable
              onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setCaptions((c) => !c); }}
              style={[styles.captionsToggle, { backgroundColor: captions ? '#008A4433' : '#1E293B' }]}
            >
              <Feather name="type" size={14} color={captions ? '#008A44' : '#64748B'} />
              <Text style={[styles.captionsLabel, { color: captions ? '#008A44' : '#64748B' }]}>CC</Text>
            </Pressable>
          </View>
        </View>

        {/* Dev preview notice */}
        {!isLiveKitAvailable() && (
          <View style={styles.devBanner}>
            <Feather name="info" size={12} color="#F59E0B" />
            <Text style={styles.devBannerText}>
              Preview mode — native dev-client build required for live video
            </Text>
          </View>
        )}
      </SafeAreaView>

      {/* Call bar */}
      <View style={[styles.callBar, { paddingBottom: bottomPad + 8 }]}>
        <CallBarBtn
          icon={muted ? 'mic-off' : 'mic'}
          label={muted ? 'Unmute' : 'Mute'}
          active={muted}
          accent="#E63946"
          onPress={toggleMute}
          accessibilityLabel={muted ? 'Unmute microphone' : 'Mute microphone'}
          accessibilityHint={muted ? 'Tap to unmute your microphone' : 'Tap to mute your microphone'}
        />
        <CallBarBtn
          icon={videoOff ? 'video-off' : 'video'}
          label={videoOff ? 'Start' : 'Stop'}
          active={videoOff}
          accent="#E63946"
          onPress={toggleVideo}
          accessibilityLabel={videoOff ? 'Start camera' : 'Stop camera'}
          accessibilityHint={videoOff ? 'Tap to turn on your camera' : 'Tap to turn off your camera'}
        />
        <CallBarBtn
          icon="refresh-cw"
          label="Flip"
          onPress={switchCamera}
          accessibilityLabel="Flip camera"
          accessibilityHint="Switch between front and rear camera"
        />
        <CallBarBtn
          icon="edit-3"
          label="Pad"
          active={notepadOpen}
          accent="#008A44"
          onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setNotepadOpen(true); }}
          accessibilityLabel="Open notepad"
          accessibilityHint="Open the shared notepad to type key information"
        />
        <CallBarBtn
          icon="phone-off"
          label="End"
          danger
          onPress={endCall}
          accessibilityLabel="End call"
          accessibilityHint="Leave this video call"
        />
      </View>

      {/* Collaborative notepad */}
      <CallNotepadModal visible={notepadOpen} onClose={() => setNotepadOpen(false)} />
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0F172A' },

  // Tiles
  tile: { backgroundColor: '#1E293B', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  tileAvatar:     { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  tileAvatarText: { color: '#FFFFFF', fontSize: 30, fontWeight: '800' },
  tileMeta: {
    position: 'absolute', bottom: 8, left: 8, right: 8,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: 'rgba(15,23,42,0.75)', borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 4,
  },
  tileName:    { color: '#FFFFFF', fontSize: 12, fontWeight: '600', flex: 1 },
  tileIcons:   { flexDirection: 'row', alignItems: 'center', gap: 4 },
  speakingDot: { width: 7, height: 7, borderRadius: 4 },

  // Grid layouts
  tileFullScreen:  { width: '100%', height: '100%', borderRadius: 0 },
  gridTwo:         { flex: 1, flexDirection: 'column' },
  tileHalf:        { flex: 1, borderRadius: 12, margin: 2 },
  gridThree:       { flex: 1 },
  gridThreeTop:    { flex: 1, flexDirection: 'row' },
  tileThirdTop:    { flex: 1, borderRadius: 12, margin: 2 },
  tileThirdBottom: { height: SH * 0.35, borderRadius: 12, margin: 2 },
  gridFour:        { flex: 1, flexDirection: 'row', flexWrap: 'wrap' },
  tileQuarter:     { width: '50%', height: SH * 0.5 - 60, borderRadius: 12, padding: 1 },
  emptyGrid:       { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  emptyGridText:   { color: '#475569', fontSize: 14 },

  // PiP
  pip:          { position: 'absolute', width: 90, zIndex: 30, gap: 4 },
  pipAvatar:    { width: 90, height: 120, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#008A44' },
  pipAvatarText:{ color: '#FFFFFF', fontSize: 28, fontWeight: '800' },
  pipLabel:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, backgroundColor: 'rgba(15,23,42,0.75)', borderRadius: 6, paddingVertical: 3 },
  pipName:      { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },

  // Top HUD
  topHud:        { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, paddingHorizontal: 12, gap: 6 },
  topHudInner:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roomInfo:      { flexDirection: 'row', alignItems: 'center', gap: 10 },
  connBadge:     { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
  connDot:       { width: 6, height: 6, borderRadius: 3 },
  connText:      { fontSize: 11, fontWeight: '700' },
  timer:         { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  hudRight:      { flexDirection: 'row', alignItems: 'center', gap: 8 },
  participantCount: { color: '#94A3B8', fontSize: 11 },
  captionsToggle:{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
  captionsLabel: { fontSize: 11, fontWeight: '700' },
  devBanner:     { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#F59E0B22', borderRadius: 8, padding: 8 },
  devBannerText: { color: '#F59E0B', fontSize: 11, flex: 1 },

  // Call bar
  callBar:     { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-around', paddingHorizontal: 8, paddingTop: 12, backgroundColor: 'rgba(15,23,42,0.9)', zIndex: 10 },
  callBarBtn:  { alignItems: 'center', justifyContent: 'center', width: 60, height: 60, borderRadius: 30, gap: 3 },
  callBarLabel:{ fontSize: 9, fontWeight: '600' },
});
