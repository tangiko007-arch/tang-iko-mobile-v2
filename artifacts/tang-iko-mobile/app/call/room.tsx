/**
 * app/call/room.tsx
 *
 * Multi-party LiveKit video call room.
 *
 * Runtime behaviour
 * ─────────────────
 * • Expo Go / web  → UI preview with mock participants (isLiveKitAvailable() false).
 * • Native build   → real LiveKit connection; mocks never shown (isLiveKitAvailable() true).
 *
 * Params:
 *   callId          — database call ID (required for real calls)
 *   participantName — display name override (optional; session fallback used)
 *
 * Connection flow (native):
 *   callId → getCall() → requestPermissions → fetchCallToken(callId)
 *          → Room.connect(wsUrl, token) → publish local tracks → subscribe to remote
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Dimensions,
  FlatList,
  Modal,
  PanResponder,
  PermissionsAndroid,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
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
import {
  getCall,
  addParticipant,
  removeParticipant,
  cancelCall as apiCancelCall,
  endCall    as apiEndCall,
  leaveCall  as apiLeaveCall,
  failCall   as apiFailCall,
  heartbeatCall,
} from '@/services/callApi';
import type { CallParticipant } from '@/services/callApi';
import {
  isPrewarmedMediaUsable,
  prepareCallMedia,
  recreateCallMedia,
  releasePrewarmedCallMedia,
  subscribeToPrewarmedCallMedia,
  transferPrewarmedCallMediaToRoom,
} from '@/services/prewarmedCallMedia';
import type { PrewarmedCallMedia } from '@/services/prewarmedCallMedia';
import { saveTranscript } from '@/services/transcriptApi';
import type { TranscriptSegmentInput } from '@/services/transcriptApi';
import { recordDiagnosticCheckpoint } from '@/services/diagnosticLogger';
import { teardownLiveKitRoom } from '@/services/liveKitRoomCleanup';
import {
  startCallForegroundService,
  stopCallForegroundService,
} from '@/services/callForegroundService';
import { ParticipantListSheet } from '@/components/call/ParticipantListSheet';
import { ContactPickerModal }   from '@/components/call/ContactPickerModal';

// livekit-client is a pure JS SDK — safe to import statically on all platforms.
import { Room, RoomEvent, Track, ConnectionState } from 'livekit-client';
import type { RemoteParticipant, LocalParticipant, VideoTrack as LKVideoTrack, Participant as LKParticipant, TranscriptionSegment } from 'livekit-client';
// Room type alias for the LiveCaptionsOverlay prop (same type, explicit alias for clarity)
type LiveKitRoom = Room;
// VideoView and AudioSession are native-only components.
// Platform-split module resolution: Metro picks liveKitComponents.native.ts on
// Android/iOS (real @livekit/react-native exports) and liveKitComponents.web.ts
// on Expo Web (no-op stubs) — @livekit/react-native never enters the web bundle.
import { VideoView, AudioSession } from '@/services/liveKitComponents';
import { useRingtone } from '@/hooks/useRingtone';

const { width: SW, height: SH } = Dimensions.get('window');
const AUDIO_SESSION_STOP_TIMEOUT_MS = 1_200;
const NATIVE_MEDIA_OPERATION_TIMEOUT_MS = 900;
let audioSessionStopInFlight: Promise<void> | null = null;

function stopAudioSessionSafely(reason: string): Promise<void> {
  if (!audioSessionStopInFlight) {
    const nativeStop = AudioSession.stopAudioSession().catch((error) => {
      console.warn(`[CALLROOM] Audio session stop failed (${reason}):`, error);
    });
    audioSessionStopInFlight = nativeStop;
    void nativeStop.finally(() => {
      if (audioSessionStopInFlight === nativeStop) audioSessionStopInFlight = null;
    });
  }

  const nativeStop = audioSessionStopInFlight;
  return (async () => {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const timedOut = new Promise<void>((resolve) => {
      timeout = setTimeout(() => {
        console.warn(`[CALLROOM] Audio session stop timed out (${reason})`);
        resolve();
      }, AUDIO_SESSION_STOP_TIMEOUT_MS);
    });
    await Promise.race([nativeStop, timedOut]);
    if (timeout) clearTimeout(timeout);
  })();
}

async function stopCallForegroundServiceSafely(reason: string): Promise<void> {
  try {
    await stopCallForegroundService();
  } catch (error) {
    console.warn(`[CALLROOM] Foreground service stop failed (${reason}):`, error);
  }
}

async function waitForNativeMediaOperation(operation: Promise<void>): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const settledOperation = operation.catch(() => {
    // The originating control handler reports this error. A failed camera or
    // microphone operation must never prevent teardown from continuing.
  });
  const timedOut = new Promise<void>((resolve) => {
    timeout = setTimeout(() => {
      console.warn('[CALLROOM] Native media operation timed out during teardown');
      resolve();
    }, NATIVE_MEDIA_OPERATION_TIMEOUT_MS);
  });
  await Promise.race([settledOperation, timedOut]);
  if (timeout) clearTimeout(timeout);
}

// ─── Colours ──────────────────────────────────────────────────────────────────

const ROLE_COLORS: Record<string, string> = {
  deaf_user:    '#008A44',
  interpreter:  '#F36F21',
  doctor_nurse: '#3B82F6',
  family_member:'#8B5CF6',
  hearing_user: '#14B8A6',
  participant:  '#64748B',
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
  /** Present in native builds; null in Expo Go mock mode. */
  lkParticipant:   RemoteParticipant | null;
}

// ─── Permission helper (Android) ──────────────────────────────────────────────

async function requestCallPermissions(callType: 'audio' | 'video'): Promise<{ audioOnly: boolean }> {
  if (Platform.OS !== 'android') return { audioOnly: false };

  if (callType === 'video') {
    const results = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      PermissionsAndroid.PERMISSIONS.CAMERA,
    ]);
    if (results[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] !== PermissionsAndroid.RESULTS.GRANTED) {
      throw new Error('Microphone access is required for calls.');
    }
    const cameraGranted = results[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED;
    return { audioOnly: !cameraGranted };
  }

  // Audio-only call: just microphone
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  if (result !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Microphone access is required for calls.');
  }
  return { audioOnly: false };
}

// ─── Map LiveKit remote participant → display Participant ─────────────────────

function mapRemoteParticipant(
  lkP:              RemoteParticipant,
  activeSpeakerIds: Set<string>,
): Participant {
  const camPub = lkP.getTrackPublication(Track.Source.Camera);
  const micPub = lkP.getTrackPublication(Track.Source.Microphone);
  return {
    sid:             lkP.sid,
    identity:        lkP.identity,
    name:            lkP.name ?? lkP.identity,
    role:            'participant',
    isSpeaking:      activeSpeakerIds.has(lkP.identity),
    isCameraEnabled: !!(camPub && !camPub.isMuted && camPub.track),
    isMicEnabled:    !!(micPub && !micPub.isMuted && micPub.track),
    lkParticipant:   lkP,
  };
}

// ─── Error Boundary ───────────────────────────────────────────────────────────
//
// Catches any render-time throw inside the call room tree (e.g. null deref in
// ParticipantTile, bad VideoView prop) and shows a dark fallback instead of a
// white/blank screen. Without this, an unhandled render error causes React to
// unmount the entire tree and leave the user on whatever was behind it.

interface CallRoomEBState { hasError: boolean; errorMsg: string }

class CallRoomErrorBoundary extends React.Component<
  { children: React.ReactNode },
  CallRoomEBState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }

  static getDerivedStateFromError(err: unknown): CallRoomEBState {
    return {
      hasError: true,
      errorMsg: err instanceof Error ? err.message : 'An unexpected error occurred.',
    };
  }

  componentDidCatch(err: unknown, info: React.ErrorInfo) {
    console.error('[CallRoom] Render error caught by boundary:', err, info?.componentStack);
    void recordDiagnosticCheckpoint('VIDEO_RENDER_ERROR', {
      screen: 'call/room',
      error: err,
      metadata: { phase: 'call_room_error_boundary' },
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={{ flex: 1, backgroundColor: '#0B0F17', alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          <StatusBar barStyle="light-content" backgroundColor="#0B0F17" />
          <Feather name="alert-triangle" size={44} color="#E63946" />
          <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginTop: 16, textAlign: 'center' }}>
            Something went wrong
          </Text>
          <Text style={{ color: '#94A3B8', fontSize: 14, marginTop: 8, textAlign: 'center', lineHeight: 21 }}>
            {this.state.errorMsg}
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

function isRenderableVideoTrack(track: LKVideoTrack | null | undefined): track is LKVideoTrack {
  if (!track) return false;
  try {
    // A LiveKit track may be replaced or stopped between the room event and
    // React's commit. Never hand an ended native MediaStreamTrack to VideoView.
    return track.mediaStreamTrack?.readyState !== 'ended';
  } catch {
    return false;
  }
}

function VideoRenderFallback({ source }: { source: 'local' | 'remote' }) {
  return (
    <View
      style={{
        ...StyleSheet.absoluteFillObject,
        backgroundColor: '#111827',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      accessibilityLabel={`${source === 'local' ? 'Your' : 'Participant'} video unavailable`}
    >
      <Feather name="video-off" size={28} color="#64748B" />
      <Text style={{ color: '#94A3B8', fontSize: 11, marginTop: 8 }}>
        Video unavailable
      </Text>
    </View>
  );
}

// ─── Gated VideoView wrappers (TANG-DIAG-005) ─────────────────────────────────
//
// Each wrapper truly gates the native VideoView behind a START checkpoint:
//   1. A useEffect persists LOCAL/REMOTE_VIDEO_RENDER_START when the track prop
//      arrives. The VideoView is rendered only AFTER that Promise resolves
//      (gated = true). Until then a placeholder View fills the space.
//   2. On the first layout of the outer wrapper, *_RENDER_OK is recorded.
//   3. When the track prop changes the gate resets — the new track goes through
//      the same START→mount→OK cycle.
//
// Only safe metadata is logged: trackExists, muted, source, readyState.
// No identity, name, token, or track ID is ever stored.

function LocalVideoViewGated({
  videoTrack,
  callId,
  callType,
  style,
  objectFit,
  mirror,
}: {
  videoTrack: LKVideoTrack;
  callId?: string;
  callType?: 'audio' | 'video';
  style?: object;
  objectFit?: 'contain' | 'cover';
  mirror?: boolean;
}) {
  const [preparedTrack, setPreparedTrack] = React.useState<LKVideoTrack | null>(null);
  const renderedOkRef = React.useRef(false);
  const gated = preparedTrack === videoTrack && isRenderableVideoTrack(preparedTrack);

  React.useEffect(() => {
    let active = true;
    setPreparedTrack(null);
    renderedOkRef.current = false;

    if (!isRenderableVideoTrack(videoTrack)) {
      void recordDiagnosticCheckpoint('LOCAL_VIDEO_RENDER_INVALID', {
        screen: 'call/room',
        callId,
        callType,
        metadata: { source: 'local', reason: 'track_not_renderable' },
      });
      return () => { active = false; };
    }

    recordDiagnosticCheckpoint('LOCAL_VIDEO_RENDER_START', {
      screen: 'call/room',
      callId,
      callType,
      metadata: {
        trackExists: true,
        muted: videoTrack.isMuted,
        source: 'local',
        readyState: videoTrack.mediaStreamTrack?.readyState ?? 'unknown',
      },
    }).then(() => {
      if (active) setPreparedTrack(videoTrack);
    }).catch(() => {
      // Fail closed: without a persisted START checkpoint the diagnostic build
      // must not hand this track to the native VideoView.
    });
    return () => {
      active = false;
    };
  }, [callId, callType, videoTrack]);

  return (
    <View style={style ?? StyleSheet.absoluteFillObject}>
      {gated ? (
        <View
          style={StyleSheet.absoluteFillObject}
          onLayout={() => {
            if (!renderedOkRef.current) {
              renderedOkRef.current = true;
              void recordDiagnosticCheckpoint('LOCAL_VIDEO_RENDER_OK', {
                screen: 'call/room',
                callId,
                callType,
                metadata: { source: 'local' },
              });
            }
          }}
        >
          <VideoView
            videoTrack={preparedTrack}
            style={StyleSheet.absoluteFillObject}
            objectFit={objectFit ?? 'cover'}
            mirror={mirror}
          />
        </View>
      ) : (
        <VideoRenderFallback source="local" />
      )}
    </View>
  );
}

function RemoteVideoViewGated({
  videoTrack,
  trackSid,
  callId,
  callType,
  style,
  objectFit,
}: {
  videoTrack: LKVideoTrack;
  trackSid?: string;
  callId?: string;
  callType?: 'audio' | 'video';
  style?: object;
  objectFit?: 'contain' | 'cover';
}) {
  const [preparedTrack, setPreparedTrack] = React.useState<LKVideoTrack | null>(null);
  const renderedOkRef = React.useRef(false);
  const gated = preparedTrack === videoTrack && isRenderableVideoTrack(preparedTrack);

  React.useEffect(() => {
    let active = true;
    setPreparedTrack(null);
    renderedOkRef.current = false;
    if (!isRenderableVideoTrack(videoTrack)) {
      void recordDiagnosticCheckpoint('REMOTE_VIDEO_RENDER_INVALID', {
        screen: 'call/room',
        callId,
        callType,
        metadata: { source: 'remote', reason: 'track_not_renderable' },
      });
      return () => { active = false; };
    }
    recordDiagnosticCheckpoint('REMOTE_VIDEO_RENDER_START', {
      screen: 'call/room',
      callId,
      callType,
      metadata: {
        trackExists: true,
        muted: videoTrack.isMuted,
        source: 'remote',
        readyState: videoTrack.mediaStreamTrack?.readyState ?? 'unknown',
      },
    }).then(() => {
      if (active) setPreparedTrack(videoTrack);
    }).catch(() => {
      // Fail closed for the same reason as the local VideoView gate.
    });
    return () => {
      active = false;
    };
  }, [callId, callType, videoTrack]);

  return (
    <View style={style ?? StyleSheet.absoluteFillObject}>
      {gated ? (
        <View
          style={StyleSheet.absoluteFillObject}
          onLayout={() => {
            if (!renderedOkRef.current) {
              renderedOkRef.current = true;
              void recordDiagnosticCheckpoint('REMOTE_VIDEO_RENDER_OK', {
                screen: 'call/room',
                callId,
                callType,
                metadata: { source: 'remote' },
              });
            }
          }}
        >
          <VideoView
            key={trackSid ?? 'no-track'}
            videoTrack={preparedTrack}
            style={StyleSheet.absoluteFillObject}
            objectFit={objectFit ?? 'cover'}
          />
        </View>
      ) : (
        <VideoRenderFallback source="remote" />
      )}
    </View>
  );
}

// ─── Participant tile ─────────────────────────────────────────────────────────

function ParticipantTile({
  participant,
  style,
  callId,
  callType,
}: {
  participant: Participant;
  style?: object;
  callId?: string;
  callType?: 'audio' | 'video';
}) {
  const accent  = ROLE_COLORS[participant.role] ?? '#64748B';
  const initial = participant.name.charAt(0).toUpperCase();

  // Attempt to render video if available (native only)
  const lkP   = participant.lkParticipant;
  const camPub = lkP?.getTrackPublication(Track.Source.Camera) ?? null;
  // Use .track directly (not the .videoTrack getter) to avoid the instanceof
  // check in the getter that can silently return undefined across Metro bundler
  // module boundaries in React Native — direct cast is unconditional.
  const videoTrack = (camPub && !camPub.isMuted && camPub.track && isLiveKitAvailable())
    ? (camPub.track as LKVideoTrack)
    : undefined;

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
      {videoTrack ? (
        <RemoteVideoViewGated
          videoTrack={videoTrack}
          trackSid={camPub?.trackSid}
          callId={callId}
          callType={callType}
          style={StyleSheet.absoluteFillObject}
          objectFit="cover"
        />
      ) : (
        <View style={[styles.tileAvatar, { backgroundColor: accent }]}>
          <Text style={styles.tileAvatarText}>{initial}</Text>
        </View>
      )}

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

function PipSelfView({
  name,
  localVideoTrack,
  videoOff,
  callId,
  callType,
}: {
  name:             string;
  /** Direct React state from CallRoomScreen — set via LocalTrackPublished event
   *  and after enableCameraAndMicrophone() resolves. Never derived at render
   *  time from the mutable LiveKit participant object. */
  localVideoTrack:  LKVideoTrack | null | undefined;
  videoOff:         boolean;
  callId?:          string;
  callType?:        'audio' | 'video';
}) {
  const pan = useRef(new Animated.ValueXY({ x: SW - 110, y: 60 })).current;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        pan.setOffset({ x: (pan.x as unknown as { _value: number })._value, y: (pan.y as unknown as { _value: number })._value });
        pan.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove:   Animated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false }),
      onPanResponderRelease: () => pan.flattenOffset(),
    })
  ).current;

  // Render video only when the track is available and the user hasn't toggled off
  const trackToRender = (!videoOff && localVideoTrack && isLiveKitAvailable())
    ? localVideoTrack
    : undefined;

  return (
    <Animated.View
      style={[styles.pip, { transform: [{ translateX: pan.x }, { translateY: pan.y }] }]}
      {...panResponder.panHandlers}
    >
      {trackToRender ? (
        <LocalVideoViewGated
          videoTrack={trackToRender}
          callId={callId}
          callType={callType}
          style={styles.pipAvatar}
          objectFit="cover"
          mirror
        />
      ) : (
        <View style={[styles.pipAvatar, { backgroundColor: '#008A44' }]}>
          <Text style={styles.pipAvatarText}>{name.charAt(0).toUpperCase()}</Text>
        </View>
      )}
      <View style={styles.pipLabel}>
        <Text style={styles.pipName}>You</Text>
        <Feather name="move" size={9} color="rgba(255,255,255,0.5)" />
      </View>
    </Animated.View>
  );
}

// ─── Participant grid ─────────────────────────────────────────────────────────

function ParticipantGrid({
  participants,
  callId,
  callType,
}: {
  participants: Participant[];
  callId?: string;
  callType?: 'audio' | 'video';
}) {
  const n = participants.length;

  if (n === 0) {
    return (
      <View style={styles.emptyGrid}>
        <Feather name="users" size={36} color="#2D3F55" />
        <Text style={styles.emptyGridText}>Waiting for participants…</Text>
      </View>
    );
  }
  if (n === 1) return <ParticipantTile participant={participants[0]} style={styles.tileFullScreen} callId={callId} callType={callType} />;
  if (n === 2) {
    return (
      <View style={styles.gridTwo}>
        {participants.map((p) => <ParticipantTile key={p.sid} participant={p} style={styles.tileHalf} callId={callId} callType={callType} />)}
      </View>
    );
  }
  if (n === 3) {
    return (
      <View style={styles.gridThree}>
        <View style={styles.gridThreeTop}>
          {participants.slice(0, 2).map((p) => <ParticipantTile key={p.sid} participant={p} style={styles.tileThirdTop} callId={callId} callType={callType} />)}
        </View>
        <ParticipantTile participant={participants[2]} style={styles.tileThirdBottom} callId={callId} callType={callType} />
      </View>
    );
  }
  // 4: fixed 2×2 grid
  if (n === 4) {
    return (
      <View style={styles.gridFour}>
        {participants.map((p) => <ParticipantTile key={p.sid} participant={p} style={styles.tileQuarter} callId={callId} callType={callType} />)}
      </View>
    );
  }
  // 5+: scrollable 2-column grid — no artificial participant cap
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.gridFivePlus}>
      {participants.map((p) => <ParticipantTile key={p.sid} participant={p} style={styles.tileFivePlus} callId={callId} callType={callType} />)}
    </ScrollView>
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

function CallRoomScreen() {
  const router      = useRouter();
  const { session } = useAuth();
  const safeInsets  = useSafeAreaInsets();

  const params = useLocalSearchParams<{
    callId:          string;
    participantName: string;
    callType:        string;
  }>();

  const callId          = params.callId ?? '';
  const participantName = params.participantName ?? session?.user.fullName ?? 'You';
  // callType from navigation params — set by find-interpreter.tsx at call creation.
  // Used for the Phase 9 "Starting call…" overlay BEFORE getCall() resolves,
  // so the screen is never blank/white during the init sequence.
  const callTypeParam   = (params.callType === 'video' ? 'video' : 'audio') as 'audio' | 'video';

  const topPad    = Platform.OS === 'web' ? 24 : safeInsets.top;
  const bottomPad = Platform.OS === 'web' ? 16 : safeInsets.bottom;

  // ── LiveKit room (ref — mutating it does not cause re-renders) ──
  const roomRef = useRef<Room | null>(null);
  // lkRoom is state (not ref) so LiveCaptionsOverlay re-renders and subscribes
  // to RoomEvent.TranscriptionReceived when the room instance becomes available.
  const [lkRoom, setLkRoom] = useState<LiveKitRoom | null>(null);

  // ── UI state ──
  const [connected,        setConnected]        = useState(false);
  const [muted,            setMuted]            = useState(false);
  const [videoOff,         setVideoOff]         = useState(false);
  const [cameraFacingFront, setCameraFacingFront] = useState(true);
  const [captions,         setCaptions]         = useState(true);
  const [notepadOpen,      setNotepadOpen]      = useState(false);
  const [duration,         setDuration]         = useState(0);
  const [isHost,           setIsHost]           = useState(false);
  const [hostUserId,       setHostUserId]       = useState<string>('');
  // DB-sourced participant list — updated on connect + polled every 8 s
  const [dbParticipants,   setDbParticipants]   = useState<CallParticipant[]>([]);
  const [showParticipants, setShowParticipants] = useState(false);
  const [showAddPicker,    setShowAddPicker]    = useState(false);
  const [removingUserId,   setRemovingUserId]   = useState<string | null>(null);

  // ── LiveKit participant state ──
  const [remoteParticipants, setRemoteParticipants] = useState<RemoteParticipant[]>([]);
  const [localParticipant,   setLocalParticipant]   = useState<LocalParticipant | null>(null);
  const [activeSpeakerIds,   setActiveSpeakerIds]   = useState<Set<string>>(new Set());
  // Bump to force re-render when local tracks change
  const [localTrackVersion,  setLocalTrackVersion]  = useState(0);
  // Direct React state for the local camera track — updated via LocalTrackPublished /
  // LocalTrackUnpublished events and explicitly after enableCameraAndMicrophone().
  // More reliable than deriving from localParticipant.getTrackPublication() at render
  // time because the LiveKit participant object mutates silently without React knowing.
  const [localVideoTrack,    setLocalVideoTrack]    = useState<LKVideoTrack | null>(null);

  // ── In-app outgoing ringtone ──────────────────────────────────────────────
  // Plays from when the caller connects to LiveKit until the remote participant
  // (interpreter) joins — signals "ringing the other person".
  const { play: playRingtone, stop: stopRingtone } = useRingtone();

  // ── FIX-014: connection state ─────────────────────────────────────────────
  const [connectionState, setConnectionState] = useState<
    'connecting' | 'connected' | 'reconnecting' | 'failed'
  >('connecting');

  // ── FIX-015: DB-level call status ─────────────────────────────────────────
  // Tracks what the server says the call status is (distinct from LiveKit
  // connectionState). Used to show Calling/Ringing/Declined/Cancelled in HUD.
  const [dbCallStatus, setDbCallStatus] = useState<string>('calling');

  // ── FIX-014: audio output routing ─────────────────────────────────────────
  const [availableOutputs, setAvailableOutputs] = useState<string[]>([]);
  const [currentOutput,    setCurrentOutput]    = useState<string | null>(null);
  const [showOutputPicker, setShowOutputPicker] = useState(false);

  // ── Transcript accumulation refs (FIX-012) ────────────────────────────────
  // Only final segments are stored. Refs are used (not state) to avoid
  // triggering re-renders on every transcription event during the call.
  const finalSegmentsRef  = useRef<TranscriptSegmentInput[]>([]);
  const seenSegmentIdsRef = useRef<Set<string>>(new Set());
  const segSeqRef         = useRef(0);

  // ── Post-call save prompt (FIX-012) ──────────────────────────────────────
  const [showSavePrompt,   setShowSavePrompt]   = useState(false);
  const [savingTranscript, setSavingTranscript] = useState(false);
  const [saveError,        setSaveError]        = useState<string | null>(null);
  const [savedCallId,      setSavedCallId]      = useState<string | null>(null);

  // ── HOTFIX-005: Android permission gate ───────────────────────────────────
  // Permissions must be explicitly granted BEFORE AudioSession.configureAudio()
  // or room.connect() are called. On Android, requesting permissions inside the
  // async connect flow (after the Room object exists) can crash because the
  // WebRTC native module may try to enumerate devices during initialization.
  // On iOS and web/Expo Go, the OS handles permissions lazily — skip the gate.
  const [permissionStatus, setPermissionStatus] = useState<'checking' | 'granted' | 'denied'>(
    (Platform.OS !== 'android' || !isLiveKitAvailable()) ? 'granted' : 'checking'
  );

  // ── Phase 10: per-step init error — persistent error screen ───────────────
  // Replaces transient Alerts so a crash during the init sequence always leaves
  // the screen in a renderable state with "Try Again" / "Go Back" options.
  const [initError, setInitError] = useState<{ phase: string; message: string } | null>(null);
  const [connectAttempt, setConnectAttempt] = useState(0);

  // ── FIX-014 refs ──────────────────────────────────────────────────────────
  /** Prevents duplicate room.connect() if effect fires while connecting. */
  const isConnectingRef          = useRef(false);
  /** Set true before intentional end/leave so Disconnected handler won't double-call leave API. */
  const intentionalDisconnectRef = useRef(false);
  /** Persists call type for use inside event-handler closures. */
  const callTypeRef              = useRef<'audio' | 'video'>('audio');
  /** Ensures the duration timer starts exactly once on first connection. */
  const timerStartedRef          = useRef(false);
  /** Set true when at least one remote participant has joined (LiveKit).
   *  Used by the Disconnected handler to decide: failCall (never connected)
   *  vs leaveCall (was connected then lost). */
  const everConnectedRef         = useRef(false);
  /** Tracks a visible pre-connect failure so leaving (not retrying) can fail the DB call. */
  const initFailedRef            = useRef(false);
  /** Prevents state updates from asynchronous native cleanup after route unmount. */
  const screenMountedRef         = useRef(true);
  /** Serializes call exits so rapid taps and terminal events cannot teardown twice. */
  const exitInFlightRef          = useRef(false);
  /** One native camera/microphone operation may run at a time. */
  const nativeMediaOperationRef  = useRef<Promise<void> | null>(null);
  /** Invalidates native operations that outlive the room generation they began in. */
  const mediaOperationGenerationRef = useRef(0);
  /** Makes current-room teardown idempotent while native cleanup is in flight. */
  const teardownOperationRef     = useRef<Promise<void> | null>(null);
  /** Latest lifecycle state, used to coalesce rapid background/active changes. */
  const appStateRef              = useRef(AppState.currentState);
  /** Delayed terminal-state navigation must be cancelled on every other exit. */
  const exitTimersRef            = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const clearExitTimers = useCallback(() => {
    for (const timer of exitTimersRef.current) clearTimeout(timer);
    exitTimersRef.current.clear();
  }, []);

  const resetRoomMediaState = useCallback(() => {
    if (!screenMountedRef.current) return;
    setLkRoom(null);
    setLocalParticipant(null);
    setLocalVideoTrack(null);
    setRemoteParticipants([]);
    setActiveSpeakerIds(new Set());
    setConnected(false);
    setAvailableOutputs([]);
    setCurrentOutput(null);
    setShowOutputPicker(false);
    setShowParticipants(false);
    setShowAddPicker(false);
  }, []);

  const teardownCurrentRoom = useCallback((reason: string): Promise<void> => {
    if (teardownOperationRef.current) return teardownOperationRef.current;

    clearExitTimers();
    mediaOperationGenerationRef.current += 1;
    const teardown = (async () => {
      try {
        const nativeOperation = nativeMediaOperationRef.current;
        if (nativeOperation) await waitForNativeMediaOperation(nativeOperation);

        isConnectingRef.current = false;
        const room = roomRef.current;
        if (room) roomRef.current = null;

        // Clear every React-held native track/room reference before navigation.
        resetRoomMediaState();
        releasePrewarmedCallMedia(callId, { force: true });

        if (room) await teardownLiveKitRoom(room, reason);
        await stopAudioSessionSafely(reason);
      } finally {
        await stopCallForegroundServiceSafely(reason);
      }
    })().catch((error) => {
      console.warn(`[CALLROOM] Teardown failed (${reason}):`, error);
    });

    teardownOperationRef.current = teardown;
    void teardown.finally(() => {
      if (teardownOperationRef.current === teardown) teardownOperationRef.current = null;
    });
    return teardown;
  }, [callId, clearExitTimers, resetRoomMediaState]);

  const leaveCallRoute = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  }, [router]);

  const navigateBackAfterCleanup = useCallback(async (reason: string) => {
    if (exitInFlightRef.current) return;
    exitInFlightRef.current = true;
    intentionalDisconnectRef.current = true;
    try {
      await teardownCurrentRoom(reason);
    } finally {
      if (screenMountedRef.current) leaveCallRoute();
    }
  }, [leaveCallRoute, teardownCurrentRoom]);

  const scheduleExitAfterCleanup = useCallback((delayMs: number, reason: string) => {
    if (exitInFlightRef.current) return;
    exitInFlightRef.current = true;
    intentionalDisconnectRef.current = true;
    const cleanup = teardownCurrentRoom(reason);
    const timer = setTimeout(() => {
      exitTimersRef.current.delete(timer);
      void cleanup.finally(() => {
        if (screenMountedRef.current) leaveCallRoute();
      });
    }, delayMs);
    exitTimersRef.current.add(timer);
  }, [leaveCallRoute, teardownCurrentRoom]);

  useEffect(() => {
    screenMountedRef.current = true;
    return () => {
      screenMountedRef.current = false;
      clearExitTimers();
    };
  }, [clearExitTimers]);

  const runNativeMediaOperation = useCallback(async (
    label: string,
    operation: () => Promise<void>,
  ): Promise<boolean> => {
    if (exitInFlightRef.current || nativeMediaOperationRef.current) return false;

    const operationGeneration = mediaOperationGenerationRef.current;
    const operationRoom = roomRef.current;
    let operationAccepted = true;
    const nativeOperation = (async () => {
      let operationError: unknown;
      try {
        await operation();
      } catch (error) {
        operationError = error;
      }

      const becameStale =
        operationGeneration !== mediaOperationGenerationRef.current ||
        exitInFlightRef.current ||
        roomRef.current !== operationRoom;
      if (becameStale) {
        operationAccepted = false;
        if (operationRoom) {
          // The first call joins any teardown already in progress. The second
          // performs a fresh sweep after it settles, catching tracks created by
          // a native enable/flip operation that completed late.
          await teardownLiveKitRoom(operationRoom, `stale_${label}`);
          await teardownLiveKitRoom(operationRoom, `stale_${label}_resweep`);
        }
      }

      if (operationError) throw operationError;
    })();
    let trackedOperation: Promise<void>;
    trackedOperation = nativeOperation.then(
      () => {
        if (nativeMediaOperationRef.current === trackedOperation) {
          nativeMediaOperationRef.current = null;
        }
      },
      (error) => {
        if (nativeMediaOperationRef.current === trackedOperation) {
          nativeMediaOperationRef.current = null;
        }
        throw error;
      },
    );
    nativeMediaOperationRef.current = trackedOperation;
    try {
      await trackedOperation;
      return operationAccepted;
    } catch (error) {
      console.warn(`[room] ${label} error:`, error);
      return false;
    }
  }, []);

  // Bind any media prepared by the originating screen to this call and expose
  // its camera track immediately. The PiP can therefore render while token
  // retrieval and the LiveKit WebSocket connection are still in progress.
  useEffect(() => {
    if (!callId) return;

    transferPrewarmedCallMediaToRoom(callId);
    const unsubscribe = subscribeToPrewarmedCallMedia((media) => {
      if (media.callId !== callId) return;
      setLocalVideoTrack(media.videoTrack);
      if (media.status === 'ready') {
        setMuted(!media.audioTrack);
        setVideoOff(callTypeParam === 'audio' || !media.videoTrack);
      }
    });
    void prepareCallMedia(callTypeParam, callId).catch((error) => {
      console.warn('[CALLROOM] Initial media preparation failed:', error);
    });

    return unsubscribe;
  }, [callId, callTypeParam]);

  // Duration timer — starts when first connected; survives reconnect without reset
  useEffect(() => {
    if (!connected || timerStartedRef.current) return;
    timerStartedRef.current = true;
    const id = setInterval(() => setDuration((d) => d + 1), 1000);
    return () => clearInterval(id);
  }, [connected]);

  // ── HOTFIX-005: request Android permissions before entering LiveKit ────────
  // Resolved once ('granted' or 'denied') and then never re-fires unless the
  // user taps "Grant Permissions" which resets permissionStatus → 'checking'.
  // Requesting here — before Room is created — avoids native crash when
  // WebRTC tries to enumerate audio/video devices without OS permission.
  useEffect(() => {
    if (permissionStatus !== 'checking') return;
    let active = true;
    (async () => {
      try {
        const results = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          PermissionsAndroid.PERMISSIONS.CAMERA,
        ]);
        if (!active) return;
        if (results[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] !== PermissionsAndroid.RESULTS.GRANTED) {
          initFailedRef.current = true;
          setPermissionStatus('denied');
        } else {
          setPermissionStatus('granted');
        }
      } catch {
        if (active) {
          initFailedRef.current = true;
          setPermissionStatus('denied');
        }
      }
    })();
    return () => { active = false; };
  }, [permissionStatus]);

  // ── Sync remote participants from room ──
  const syncRemoteParticipants = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    setRemoteParticipants(Array.from(room.remoteParticipants.values()));
  }, []);

  // ── Sync local camera track into React state ──────────────────────────────
  // Reads the current camera publication from the LiveKit participant and
  // stores the track in React state so PipSelfView always has the latest
  // reference without polling a mutable object at render time.
  const syncLocalVideoTrack = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    setLocalVideoTrack(
      (camPub && !camPub.isMuted && camPub.track) ? (camPub.track as LKVideoTrack) : null
    );
  }, []);

  // ── Outgoing ringtone ─────────────────────────────────────────────────────
  // Ring while connected to LiveKit and waiting for the remote participant
  // (interpreter) to join. Stop the moment anyone joins or call ends.
  useEffect(() => {
    if (connected && remoteParticipants.length === 0) {
      void playRingtone();
    } else {
      void stopRingtone();
    }
  }, [connected, remoteParticipants.length, playRingtone, stopRingtone]);

  // ── DB participant poll — every 8 s once LiveKit is connected ─────────────
  // Updates the participant list shown in ParticipantListSheet and detects
  // if the current user has been removed by the host.
  useEffect(() => {
    if (!callId || !connected) return;
    let cancelled = false;

    const fetchDb = async () => {
      try {
        const data = await getCall(callId);
        if (cancelled) return;
        setHostUserId(data.createdBy);
        setDbParticipants(data.participants ?? []);
        setDbCallStatus(data.status);

        // ── FIX-015: detect remote terminal states ─────────────────────────
        // If the server has marked the call declined, cancelled, or failed
        // (e.g. all invitees declined, or caller cancelled from another device),
        // show the appropriate message in the HUD and navigate away.
        if (!intentionalDisconnectRef.current &&
            ['declined', 'cancelled', 'failed'].includes(data.status)) {
          intentionalDisconnectRef.current = true; // prevent duplicate API calls
          setConnectionState('failed');             // triggers HUD message
          scheduleExitAfterCleanup(2200, `terminal_status_${data.status}`);
          return;
        }

        // Self-removal detection: backend sets participantStatus = 'removed'
        const myPart = (data.participants ?? []).find(
          (p) => p.userId === session?.user.id
        );
        if (myPart?.participantStatus === 'removed') {
          Alert.alert('Removed', 'You have been removed from this call by the host.');
          intentionalDisconnectRef.current = true;
          void navigateBackAfterCleanup('participant_removed');
        }
      } catch {
        // Non-fatal poll error — will retry on next interval
      }
    };

    fetchDb(); // immediate first fetch when connected
    const id = setInterval(fetchDb, 8000);
    return () => { cancelled = true; clearInterval(id); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId, connected]);

  // ── Accumulate FINAL transcript segments for optional post-call save ────────
  // (FIX-012) Runs only when a LiveKit room is connected (native builds only).
  // Mock / Expo Go captions are never captured here — isLiveKitAvailable()
  // is false in that path so lkRoom is always null.
  useEffect(() => {
    if (!lkRoom || !isLiveKitAvailable()) return;

    const onTranscription = (
      segments: TranscriptionSegment[],
      participant?: LKParticipant
    ) => {
      for (const seg of segments) {
        if (!seg.final) continue;                               // skip interim
        if (seenSegmentIdsRef.current.has(seg.id)) continue;   // dedup §21
        seenSegmentIdsRef.current.add(seg.id);

        const identity    = participant?.identity ?? '';
        const isSelf      = identity === (session?.user.id ?? '');
        const speakerName = isSelf
          ? (session?.user.fullName ?? 'You')
          : (participant?.name ?? identity ?? 'Participant');

        finalSegmentsRef.current.push({
          segmentId:      seg.id,
          speakerUserId:  isSelf ? (session?.user.id ?? undefined) : undefined,
          speakerName,
          text:           seg.text,
          startedAt:      seg.startTime != null
            ? new Date(seg.startTime * 1000).toISOString()
            : undefined,
          endedAt:        seg.endTime != null
            ? new Date(seg.endTime * 1000).toISOString()
            : undefined,
          sequenceNumber: segSeqRef.current++,
        });
      }
    };

    lkRoom.on(RoomEvent.TranscriptionReceived, onTranscription);
    return () => { lkRoom.off(RoomEvent.TranscriptionReceived, onTranscription); };
  }, [lkRoom, session?.user.id, session?.user.fullName]);

  // ── Connect / mock connection ──
  useEffect(() => {
    // ── CALL_ROOM_MOUNT checkpoint ─────────────────────────────────────────
    void recordDiagnosticCheckpoint('CALL_ROOM_MOUNT', {
      screen: 'call/room',
      callId: callId || undefined,
      callType: callTypeParam,
      status: permissionStatus,
    });
    void recordDiagnosticCheckpoint('ROOM_MOUNT', {
      screen: 'call/room',
      callId: callId || undefined,
      callType: callTypeParam,
      status: permissionStatus,
    });
    console.log('[CALLROOM] MOUNT callId=' + (callId || '(none)') + ' perm=' + permissionStatus);

    // ── HOTFIX-005: wait for Android permission gate ───────────────────────
    // Do NOT create a Room or call AudioSession.configureAudio() until
    // permissions are confirmed. On non-Android this is pre-set to 'granted'.
    if (permissionStatus !== 'granted') return;

    // ── HOTFIX-003: guard against empty callId ─────────────────────────────
    // /call/room must never call getCall('') — that produces a 400/404 and
    // leaves the screen in a stuck state. Any navigation to this screen without
    // a real callId is a caller-side bug; surface it clearly and go back.
    if (!callId) {
      Alert.alert(
        'Unable to start call.',
        'No call ID was provided. Please go back and try again.',
        [{ text: 'Go Back', onPress: () => { void navigateBackAfterCleanup('missing_call_id'); } }],
      );
      return;
    }
    console.log('[CALLROOM] CALL_ID_OK');

    // ── FIX-014: duplicate-connection guard ────────────────────────────────
    // Prevents re-renders or navigation quirks from calling room.connect() twice.
    if (isConnectingRef.current || roomRef.current) return;
    isConnectingRef.current = true;

    let cancelled = false;
    let attemptRoom: Room | null = null;
    let roomSetupSucceeded = false;

    // Track the current phase so the outer catch can emit a named error checkpoint.
    // Declared outside the try so the catch block can read it.
    let currentPhase = 'init';

    (async () => {
      try {
        if (!isLiveKitAvailable()) {
          // ── Expo Go / web: show mock participants for UI preview ────────────
          await new Promise((r) => setTimeout(r, 800));
          if (!cancelled) {
            setRemoteParticipants([]);
            setConnectionState('connected');
            setConnected(true);
            roomSetupSucceeded = true;
          }
          return;
        }

        // ── NATIVE BUILD: real LiveKit connection ────────────────────────────


        // 1. Fetch call detail from DB to get callType and host status
        currentPhase = 'CALL_FETCH';
        await recordDiagnosticCheckpoint('CALL_FETCH_START', {
          screen: 'call/room',
          callId,
          callType: callTypeParam,
        });
        console.log('[CALLROOM] GET_CALL_START');
        const callData = await getCall(callId);
        if (cancelled) return;

        const resolvedCallType = callData.callType as 'audio' | 'video';
        callTypeRef.current    = resolvedCallType;
        setDbCallStatus(callData.status); // FIX-015: seed DB status for HUD
        const isCallHost       = callData.createdBy === session?.user.id;
        setIsHost(isCallHost);
        setHostUserId(callData.createdBy);
        setDbParticipants(callData.participants ?? []);
        await recordDiagnosticCheckpoint('CALL_FETCH_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
          status: callData.status,
          metadata: { isHost: isCallHost, participantCount: callData.participants?.length ?? 0 },
        });
        console.log('[CALLROOM] GET_CALL_OK callType=' + resolvedCallType + ' status=' + callData.status);

        // 2. Request device permissions (permission-boundary diagnostic)
        currentPhase = 'CALL_PERMISSION';
        await recordDiagnosticCheckpoint('CALL_PERMISSION_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] PERMISSIONS_START');
        let audioOnly = false;
        try {
          const permResult = await requestCallPermissions(resolvedCallType);
          audioOnly = permResult.audioOnly;
        } catch (permErr) {
          await recordDiagnosticCheckpoint('CALL_PERMISSION_ERROR', {
            screen: 'call/room',
            callId,
            callType: resolvedCallType,
            error: permErr,
          });
          throw new Error(
            'Microphone access is required for calls. Please enable it in Settings and try again.',
          );
        }
        if (cancelled) return;
        await recordDiagnosticCheckpoint('CALL_PERMISSION_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
          metadata: { audioOnly },
        });
        console.log('[CALLROOM] PERMISSIONS_OK audioOnly=' + audioOnly);

        // 3. Finish preparing local tracks before fetching credentials or
        // opening the LiveKit WebSocket. Entry screens start this work earlier,
        // so this normally resolves immediately.
        currentPhase = 'MEDIA_PREPARE';
        await recordDiagnosticCheckpoint('MEDIA_PREPARE_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] MEDIA_PREPARE_START');
        let preparedMedia: PrewarmedCallMedia;
        try {
          preparedMedia = await prepareCallMedia(resolvedCallType, callId);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!message.includes('superseded')) throw error;
          console.warn('[CALLROOM] Pre-warmed media invalidated; creating replacement tracks.');
          preparedMedia = await prepareCallMedia(resolvedCallType, callId);
        }
        if (cancelled) return;
        if (!isPrewarmedMediaUsable(preparedMedia, resolvedCallType)) {
          console.warn('[CALLROOM] Prepared tracks are no longer usable; recreating media.');
          // isPrewarmedMediaUsable already emitted MEDIA_TRACK_INVALID
          preparedMedia = await recreateCallMedia(resolvedCallType, callId);
        }
        if (!isPrewarmedMediaUsable(preparedMedia, resolvedCallType)) {
          throw new Error('Local media tracks could not be prepared. Please try again.');
        }
        audioOnly = preparedMedia.audioOnly;
        if (!preparedMedia.audioTrack) {
          throw new Error('Microphone track could not be prepared.');
        }
        setLocalVideoTrack(preparedMedia.videoTrack);
        setMuted(false);
        setVideoOff(resolvedCallType === 'audio' || !preparedMedia.videoTrack);
        await recordDiagnosticCheckpoint('MEDIA_PREPARE_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
          metadata: {
            hasVideo: Boolean(preparedMedia.videoTrack),
            hasAudio: Boolean(preparedMedia.audioTrack),
            audioOnly: preparedMedia.audioOnly,
            videoTrackReadyState: preparedMedia.videoTrack?.mediaStreamTrack?.readyState ?? null,
            audioTrackReadyState: preparedMedia.audioTrack?.mediaStreamTrack?.readyState ?? null,
            videoMuted: preparedMedia.videoTrack?.isMuted ?? null,
            audioMuted: preparedMedia.audioTrack?.isMuted ?? null,
          },
        });
        console.log(
          '[CALLROOM] MEDIA_PREPARE_OK video=' + Boolean(preparedMedia.videoTrack) +
          ' audio=' + Boolean(preparedMedia.audioTrack)
        );

        // 4. Fetch LiveKit token (authenticated, participant-verified)
        currentPhase = 'TOKEN';
        await recordDiagnosticCheckpoint('TOKEN_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        await recordDiagnosticCheckpoint('TOKEN_FETCH', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] TOKEN_START');
        const { token, wsUrl } = await fetchCallToken(callId);
        if (cancelled) return;

        // HOTFIX-002: Guard against empty token/wsUrl — prevents entering
        // native WebRTC initialization with invalid data (would SIGABRT).
        if (!token || !wsUrl) {
          throw new Error('Call setup failed: server did not return connection credentials.');
        }
        await recordDiagnosticCheckpoint('TOKEN_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
          // Never log the actual token, wsUrl, or their length/prefix
          metadata: { credentialsPresent: true },
        });
        console.log('[CALLROOM] TOKEN_OK');

        // 5. Create and configure the LiveKit room
        currentPhase = 'ROOM_CREATE';
        await recordDiagnosticCheckpoint('ROOM_CREATE_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        const room = new Room({
          adaptiveStream: true,
          dynacast:       true,
          videoCaptureDefaults: {
            facingMode:  'user',
            resolution:  {
              width:     SL_VIDEO_CONFIG.width,
              height:    SL_VIDEO_CONFIG.height,
              frameRate: SL_VIDEO_CONFIG.frameRate,
            },
          },
        });
        attemptRoom = room;
        roomRef.current = room;
        await recordDiagnosticCheckpoint('ROOM_CREATE_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] ROOM_CREATED');

        // 6. Attach room event listeners
        room
          .on(RoomEvent.ParticipantConnected, (participant) => {
            syncRemoteParticipants();
            void recordDiagnosticCheckpoint('REMOTE_PARTICIPANT_FOUND', {
              screen: 'call/room',
              callId,
              callType: resolvedCallType,
              metadata: { remoteParticipantCount: room.remoteParticipants.size },
            });
          })
          .on(RoomEvent.ParticipantDisconnected, () => {
            syncRemoteParticipants();
            void recordDiagnosticCheckpoint('REMOTE_PARTICIPANT_DISCONNECTED', {
              screen: 'call/room',
              callId,
              callType: resolvedCallType,
              metadata: { remoteParticipantCount: room.remoteParticipants.size },
            });
          })
          .on(RoomEvent.TrackSubscribed, (track, publication) => {
            syncRemoteParticipants();
            if (track.kind === 'video') {
              void recordDiagnosticCheckpoint('REMOTE_VIDEO_TRACK_FOUND', {
                screen: 'call/room',
                callId,
                callType: resolvedCallType,
                metadata: {
                  trackExists: true,
                  muted: publication.isMuted,
                  source: publication.source ?? 'unknown',
                  readyState: track.mediaStreamTrack?.readyState ?? 'unknown',
                },
              });
            }
          })
          .on(RoomEvent.TrackUnsubscribed,       syncRemoteParticipants)
          // TrackPublished fires when a remote participant starts publishing —
          // before autoSubscribe completes. Catch it so the grid updates even
          // when TrackSubscribed fires during a re-render batch.
          .on(RoomEvent.TrackPublished,          syncRemoteParticipants)
          .on(RoomEvent.TrackMuted,              syncRemoteParticipants)
          .on(RoomEvent.TrackUnmuted,            syncRemoteParticipants)
          .on(RoomEvent.LocalTrackPublished,     () => { if (!cancelled) { setLocalTrackVersion((v) => v + 1); syncLocalVideoTrack(); } })
          .on(RoomEvent.LocalTrackUnpublished,   () => { if (!cancelled) { setLocalTrackVersion((v) => v + 1); syncLocalVideoTrack(); } })
          .on(RoomEvent.ActiveSpeakersChanged,   (speakers) => {
            if (!cancelled) setActiveSpeakerIds(new Set(speakers.map((s) => s.identity)));
          })
          // ── FIX-014: reconnection lifecycle ──────────────────────────────
          .on(RoomEvent.Reconnecting, () => {
            if (!cancelled) {
              console.log('[CALLROOM] RECONNECTING');
              setConnectionState('reconnecting');
              // Do NOT setConnected(false) — keep DB poll and captions alive
            }
          })
          .on(RoomEvent.Reconnected, () => {
            if (!cancelled) {
              console.log('[CALLROOM] RECONNECTED');
              setConnectionState('connected');
              syncRemoteParticipants();
            }
          })
          // ── HOTFIX-006: connection state tracing ──────────────────────────
          // Logs every ConnectionState transition so network stalls are visible
          // in Metro / device logs. Drives no UI state directly — connectionState
          // is driven by the other handlers (Reconnecting, Reconnected, Disconnected).
          .on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
            if (!cancelled) {
              console.log('[CALLROOM] ConnectionStateChanged →', state);
            }
          })
          .on(RoomEvent.Disconnected, (_reason) => {
            if (cancelled || intentionalDisconnectRef.current) {
              // User-initiated end/leave — handleEndOrLeave already called the API
              return;
            }
            // Unexpected permanent disconnect (network totally lost beyond reconnect window)
            console.warn('[CALLROOM] DISCONNECTED_UNEXPECTED reason=' + _reason);
            setConnectionState('failed');
            // FIX-015: if we were never connected (pre-connect failure) → fail the call;
            // if we had a live session and then lost it → leave so others can continue.
            if (callId) {
              if (everConnectedRef.current) {
                apiLeaveCall(callId).catch((e) =>
                  console.warn('[room] Leave API on unexpected disconnect:', e)
                );
              } else {
                apiFailCall(callId).catch((e) =>
                  console.warn('[room] Fail API on pre-connect disconnect:', e)
                );
              }
            }
            // Give user 1.8 s to read the state badge before releasing the route.
            scheduleExitAfterCleanup(1800, 'unexpected_disconnect');
          });

        // 7. Configure audio session with call-type-aware defaults (FIX-014)
        //    Android: earpiece-first for audio calls; speaker-first for video
        //    iOS: respected via defaultOutput field
        //    Sequence: configureAudio (AUDIO_CONFIG) → startAudioSession (AUDIO_SESSION)
        currentPhase = 'AUDIO_CONFIG';
        await recordDiagnosticCheckpoint('AUDIO_CONFIG_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] AUDIO_CONFIG_START');
        await AudioSession.configureAudio({
          android: {
            preferredOutputList: resolvedCallType === 'audio'
              ? ['bluetooth', 'headset', 'earpiece', 'speaker']
              : ['bluetooth', 'headset', 'speaker', 'earpiece'],
            audioTypeOptions: {
              manageAudioFocus:             true,
              audioMode:                    'inCommunication',
              audioFocusMode:               'gain',
              audioAttributesUsageType:     'voiceCommunication',
              audioAttributesContentType:   'speech',
              audioStreamType:              'voiceCall',
            },
          },
          ios: { defaultOutput: resolvedCallType === 'audio' ? 'earpiece' : 'speaker' },
        });
        await recordDiagnosticCheckpoint('AUDIO_CONFIG_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] AUDIO_CONFIG_OK');

        currentPhase = 'AUDIO_SESSION';
        await recordDiagnosticCheckpoint('AUDIO_SESSION_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] AUDIO_SESSION_START');
        await AudioSession.startAudioSession();
        await recordDiagnosticCheckpoint('AUDIO_SESSION_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] AUDIO_SESSION_OK');

        // 8. Start Android's typed foreground service while the call screen is
        // still visible. Android 14+ requires camera/microphone foreground
        // services to start while their while-in-use permissions are active.
        currentPhase = 'FOREGROUND_SERVICE';
        await recordDiagnosticCheckpoint('FOREGROUND_SERVICE_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        await startCallForegroundService(
          resolvedCallType === 'video' &&
            !audioOnly &&
            Boolean(preparedMedia.videoTrack),
        );
        await recordDiagnosticCheckpoint('FOREGROUND_SERVICE_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        if (cancelled) return;

        // 9. Connect to LiveKit — 10 s hard timeout
        // room.connect() can hang indefinitely if the LiveKit server is
        // unreachable, the WebSocket handshake stalls, or the token is
        // rejected silently. Racing against a 10 s timer surfaces the
        // failure as a clear user-facing error rather than a black screen.
        setConnectionState('connecting');
        currentPhase = 'ROOM_CONNECT';
        await recordDiagnosticCheckpoint('ROOM_CONNECT_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] CONNECT_START');
        await Promise.race<void>([
          recordDiagnosticCheckpoint('LIVEKIT_CONNECT_START', {
            screen: 'call/room',
            callId,
            callType: resolvedCallType,
          }).then(() => room.connect(wsUrl, token, { autoSubscribe: true })),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error('Connection timed out. Please check your network and try again.')),
              10_000
            )
          ),
        ]);
        if (cancelled) {
          void teardownLiveKitRoom(room, 'connect_cancelled');
          return;
        }
        await recordDiagnosticCheckpoint('ROOM_CONNECT_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        await recordDiagnosticCheckpoint('LIVEKIT_CONNECT_SUCCESS', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] CONNECT_OK');

        // Tracks can be invalidated while token retrieval or room.connect is in
        // flight. Revalidate at the publication boundary and recapture once.
        currentPhase = 'MEDIA_RECREATE';
        if (!isPrewarmedMediaUsable(preparedMedia, resolvedCallType)) {
          console.warn('[CALLROOM] Tracks invalidated before publish; recreating media.');
          // isPrewarmedMediaUsable already emitted MEDIA_TRACK_INVALID
          preparedMedia = await recreateCallMedia(resolvedCallType, callId);
          if (!isPrewarmedMediaUsable(preparedMedia, resolvedCallType)) {
            throw new Error('Local media tracks became unavailable before publishing.');
          }
          audioOnly = preparedMedia.audioOnly;
          setLocalVideoTrack(preparedMedia.videoTrack);
          setMuted(false);
          setVideoOff(resolvedCallType === 'audio' || !preparedMedia.videoTrack);
          console.log('[CALLROOM] MEDIA_RECREATED_BEFORE_PUBLISH');
        }

        // 10. Publish each prepared track exactly once after connection.
        currentPhase = 'AUDIO_PUBLISH';
        const audioTrackToPublish = preparedMedia.audioTrack;
        if (!audioTrackToPublish) {
          throw new Error('Microphone track became unavailable before publishing.');
        }
        await recordDiagnosticCheckpoint('AUDIO_PUBLISH_START', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
          metadata: {
            trackExists: true,
            readyState: audioTrackToPublish.mediaStreamTrack?.readyState ?? 'unknown',
            muted: audioTrackToPublish.isMuted,
          },
        });
        await room.localParticipant.publishTrack(audioTrackToPublish);
        await recordDiagnosticCheckpoint('AUDIO_PUBLISH_OK', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
        });
        console.log('[CALLROOM] MIC_OK');
        const videoTrackToPublish = preparedMedia.videoTrack;
        if (resolvedCallType === 'video' && !audioOnly && videoTrackToPublish) {
          currentPhase = 'VIDEO_PUBLISH';
          await recordDiagnosticCheckpoint('VIDEO_PUBLISH_START', {
            screen: 'call/room',
            callId,
            callType: resolvedCallType,
            metadata: {
              trackExists: true,
              readyState: videoTrackToPublish.mediaStreamTrack?.readyState ?? 'unknown',
              muted: videoTrackToPublish.isMuted,
              source: 'camera',
            },
          });
          await room.localParticipant.publishTrack(videoTrackToPublish);
          await recordDiagnosticCheckpoint('VIDEO_PUBLISH_OK', {
            screen: 'call/room',
            callId,
            callType: resolvedCallType,
          });
          console.log('[CALLROOM] CAMERA_OK');
        }
        await recordDiagnosticCheckpoint('TRACK_PUBLISH_SUCCESS', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
          metadata: {
            hasAudio: true,
            hasVideo: resolvedCallType === 'video' && !audioOnly && Boolean(videoTrackToPublish),
          },
        });
        if (cancelled) {
          void teardownLiveKitRoom(room, 'publish_cancelled');
          return;
        }

        // 11. Update state — mark connected
        currentPhase = 'CALL_CONNECTED';
        setConnectionState('connected');
        setLocalParticipant(room.localParticipant);
        setLkRoom(room);   // expose room instance to LiveCaptionsOverlay
        setConnected(true);
        everConnectedRef.current = true; // FIX-015: we reached LiveKit connected
        initFailedRef.current = false;
        roomSetupSucceeded = true;
        syncRemoteParticipants();
        await recordDiagnosticCheckpoint('CALL_CONNECTED', {
          screen: 'call/room',
          callId,
          callType: resolvedCallType,
          status: 'connected',
          metadata: {
            remoteParticipantCount: room.remoteParticipants.size,
          },
        });
        console.log('[CALLROOM] CONNECTED');

        // 12. Fetch available audio outputs and apply call-type default (FIX-014)
        try {
          const outputs = await AudioSession.getAudioOutputs();
          if (!cancelled && outputs.length > 0) {
            setAvailableOutputs(outputs);
            // Apply preferred default based on call type
            const preferred = resolvedCallType === 'audio' ? 'earpiece' : 'speaker';
            const chosen    = outputs.includes(preferred) ? preferred : outputs[0];
            await AudioSession.selectAudioOutput(chosen);
            setCurrentOutput(chosen);
          }
        } catch (e) {
          // Non-fatal — audio still works, just no output picker UI
          console.warn('[room] Audio output init error:', e);
        }

      } catch (err) {
        if (!cancelled) {
          const errMsg = err instanceof Error ? err.message : String(err);
          // Emit a phase-specific error checkpoint so the exact failed step is clear
          const phaseErrorCheckpoint = `${currentPhase}_ERROR`;
          void recordDiagnosticCheckpoint(phaseErrorCheckpoint, {
            screen: 'call/room',
            callId,
            callType: callTypeParam,
            error: err,
            status: 'failed',
          });
          // Always also emit the canonical CALL_CONNECT_ERROR for observability
          void recordDiagnosticCheckpoint('CALL_CONNECT_ERROR', {
            screen: 'call/room',
            callId,
            callType: callTypeParam,
            error: err,
            status: 'failed',
            metadata: { phase: currentPhase },
          });
          console.error('[CALLROOM] INIT_FAILED phase=' + currentPhase + ' —', errMsg);
          setConnectionState('failed');
          initFailedRef.current = !everConnectedRef.current;
          if (attemptRoom) {
             void teardownLiveKitRoom(attemptRoom, 'initialization_failed');
            if (roomRef.current === attemptRoom) roomRef.current = null;
            attemptRoom = null;
          }
           void stopAudioSessionSafely('initialization_failed');
          void stopCallForegroundServiceSafely('initialization_failed');
          releasePrewarmedCallMedia(callId, { force: true });

          // Phase 10: persistent error screen for pre-connect failures.
          // If we were already in an active call, fall back to Alert (less disruptive).
          if (!everConnectedRef.current) {
            setInitError({ phase: currentPhase, message: errMsg });
          } else {
            const isTimeout = errMsg.toLowerCase().includes('timed out');
            Alert.alert(
              'Call Connection Failed',
              isTimeout
                ? 'The call connection timed out. Please check your network and try again.'
                : 'Could not connect to the call. Please check your network or try again.',
              [{ text: 'Go Back', onPress: () => { void navigateBackAfterCleanup('connection_failed'); } }]
            );
          }
        }
      } finally {
        // The success path transfers ongoing ownership to CallRoom. Every
        // aborted/failed setup path tears down both LiveKit and native capture,
        // including cancellation between awaited initialization steps.
        if (!roomSetupSucceeded) {
          if (attemptRoom) {
             void teardownLiveKitRoom(attemptRoom, 'setup_aborted');
            if (roomRef.current === attemptRoom) roomRef.current = null;
            attemptRoom = null;
          }
          isConnectingRef.current = false;
           void stopAudioSessionSafely('setup_aborted');
          void stopCallForegroundServiceSafely('setup_aborted');
          releasePrewarmedCallMedia(callId, { force: true });
        }
      }
    })();

    return () => {
      cancelled = true;
      isConnectingRef.current = false;
      mediaOperationGenerationRef.current += 1;
      const room = roomRef.current;
      if (room) roomRef.current = null;
      if (screenMountedRef.current) resetRoomMediaState();

      const nativeOperation = nativeMediaOperationRef.current;
      void (async () => {
        try {
          if (nativeOperation) await waitForNativeMediaOperation(nativeOperation);
          releasePrewarmedCallMedia(callId, { force: true });
          if (room) await teardownLiveKitRoom(room, 'connect_effect_cleanup');
          await stopAudioSessionSafely('connect_effect_cleanup');
        } finally {
          await stopCallForegroundServiceSafely('connect_effect_cleanup');
        }
      })();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId, permissionStatus, connectAttempt]);

  // Keep the server-side session alive while this route is mounted. This
  // covers the calling/ringing/connecting window as well as an established
  // LiveKit room, so a slow native setup is not mistaken for a ghost call.
  useEffect(() => {
    if (!callId || connectionState === 'failed') return;

    const sendHeartbeat = () => {
      void heartbeatCall(callId).catch((error) => {
        console.warn('[room] Call heartbeat failed:', error);
      });
    };
    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 10_000);
    return () => clearInterval(interval);
  }, [callId, connectionState]);

  // If the connection effect never starts, still release prepared tracks.
  // A visible initialization failure remains retryable; only mark the DB call
  // failed when the user actually leaves that error screen.
  useEffect(
    () => () => {
      void teardownCurrentRoom('route_unmount');
      if (callId && initFailedRef.current && !everConnectedRef.current) {
        apiFailCall(callId).catch((error) => {
          console.warn('[room] Fail API when abandoning init error:', error);
        });
      }
    },
    [callId, teardownCurrentRoom],
  );

  // ── FIX-014 Part 17: App background / foreground ──────────────────────────
  // The active foreground service keeps the LiveKit room/audio eligible to run
  // in Android's background. We pause camera capture while not visible and
  // resume it on return. Full room teardown belongs to an explicit exit, route
  // unmount, or unrecoverable disconnect.
  useEffect(() => {
    if (!isLiveKitAvailable()) return;

    const reconcileCameraForAppState = async (room: Room) => {
      const inFlight = nativeMediaOperationRef.current;
      if (inFlight) await waitForNativeMediaOperation(inFlight);
      if (
        nativeMediaOperationRef.current ||
        exitInFlightRef.current ||
        roomRef.current !== room
      ) {
        return;
      }

      const cameraPublication = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (appStateRef.current === 'background') {
        if (!videoOff && cameraPublication?.track) {
          await runNativeMediaOperation('camera pause on background', async () => {
            await room.localParticipant.setCameraEnabled(false);
          });
        }
        return;
      }

      if (
        appStateRef.current === 'active' &&
        !videoOff &&
        (!cameraPublication?.track || cameraPublication.isMuted)
      ) {
        const resumed = await runNativeMediaOperation('camera resume on foreground', async () => {
          await room.localParticipant.setCameraEnabled(true, {
            facingMode: cameraFacingFront ? 'user' : 'environment',
          });
        });
        if (
          resumed &&
          screenMountedRef.current &&
          roomRef.current === room &&
          !exitInFlightRef.current
        ) {
          setLocalTrackVersion((version) => version + 1);
          syncLocalVideoTrack();
        }
      }
    };

    const sub = AppState.addEventListener('change', (nextState) => {
      appStateRef.current = nextState;
      const room = roomRef.current;
      if (!room || exitInFlightRef.current) return;
      void reconcileCameraForAppState(room);
    });

    return () => sub.remove();
  }, [
    cameraFacingFront,
    runNativeMediaOperation,
    syncLocalVideoTrack,
    videoOff,
  ]);

  // ── Control handlers ──────────────────────────────────────────────────────

  const toggleMute = useCallback(async () => {
    if (exitInFlightRef.current) return;
    const newMuted = !muted;
    const room = roomRef.current;
    if (!room || !isLiveKitAvailable()) {
      setMuted(newMuted);
      return;
    }

    const succeeded = await runNativeMediaOperation('setMicrophoneEnabled', async () => {
      await room.localParticipant.setMicrophoneEnabled(!newMuted);
    });
    if (
      succeeded &&
      screenMountedRef.current &&
      roomRef.current === room &&
      !exitInFlightRef.current
    ) {
      setMuted(newMuted);
    }
  }, [muted, runNativeMediaOperation]);

  const toggleVideo = useCallback(async () => {
    if (exitInFlightRef.current) return;
    const newOff = !videoOff;
    const room = roomRef.current;
    if (!room || !isLiveKitAvailable()) {
      setVideoOff(newOff);
      return;
    }

    if (!newOff) {
      try {
        // Android 14 requires the running foreground service to advertise the
        // camera type before camera capture begins. Re-starting the same service
        // promotes its type without replacing the call notification.
        await startCallForegroundService(true);
      } catch (error) {
        console.warn('[room] Camera foreground-service promotion failed:', error);
        if (screenMountedRef.current && !exitInFlightRef.current) {
          Alert.alert(
            'Unable to start video',
            'Android could not keep camera access active for this call. Please try again.',
          );
        }
        return;
      }
      if (exitInFlightRef.current || roomRef.current !== room) return;
    }

    const succeeded = await runNativeMediaOperation('setCameraEnabled', async () => {
      await room.localParticipant.setCameraEnabled(!newOff, {
        facingMode: cameraFacingFront ? 'user' : 'environment',
      });
    });
    if (
      succeeded &&
      screenMountedRef.current &&
      roomRef.current === room &&
      !exitInFlightRef.current
    ) {
      setVideoOff(newOff);
      setLocalTrackVersion((v) => v + 1);
      syncLocalVideoTrack();
    }
  }, [cameraFacingFront, runNativeMediaOperation, syncLocalVideoTrack, videoOff]);

  const switchCamera = useCallback(async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (exitInFlightRef.current) return;
    const newFront = !cameraFacingFront;
    const room = roomRef.current;
    if (!room || !isLiveKitAvailable()) {
      setCameraFacingFront(newFront);
      return;
    }
    if (videoOff) {
      setCameraFacingFront(newFront);
      return;
    }

    const succeeded = await runNativeMediaOperation('camera flip', async () => {
      try {
        // Disable then re-enable with new facing mode.
        await room.localParticipant.setCameraEnabled(false);
        await room.localParticipant.setCameraEnabled(true, {
          facingMode: newFront ? 'user' : 'environment',
        });
      } catch (error) {
        // Restore the prior camera only if teardown has not started.
        if (roomRef.current === room && !exitInFlightRef.current) {
          try {
            await room.localParticipant.setCameraEnabled(true, {
              facingMode: cameraFacingFront ? 'user' : 'environment',
            });
          } catch (restoreError) {
            console.warn('[room] Camera restore after flip error:', restoreError);
          }
        }
        throw error;
      }
    });
    if (
      succeeded &&
      screenMountedRef.current &&
      roomRef.current === room &&
      !exitInFlightRef.current
    ) {
      setCameraFacingFront(newFront);
      setLocalTrackVersion((v) => v + 1);
      syncLocalVideoTrack();
    }
  }, [cameraFacingFront, runNativeMediaOperation, syncLocalVideoTrack, videoOff]);

  const handleEndOrLeave = useCallback(() => {
    const isHostCall = isHost;
    // FIX-015: Before any recipient accepts, the host must CANCEL — not END.
    // /cancel → status=cancelled (missed for invitees); /end → status=completed.
    // `connected` is true once we've reached a LiveKit session; while it's false
    // the call is still in calling/ringing state and /cancel is the correct verb.
    const isPreConnect = isHostCall && !connected;
    const title   = isPreConnect ? 'Cancel call'       : isHostCall ? 'End call'                   : 'Leave call';
    const message = isPreConnect ? 'Cancel this call?' : isHostCall ? 'End this call for everyone?' : 'Leave this call?';
    const btnText = isPreConnect ? 'Cancel call'       : isHostCall ? 'End call'                   : 'Leave';

    Alert.alert(title, message, [
      { text: 'Stay', style: 'cancel' },
      {
        text: btnText,
        style: 'destructive',
        onPress: async () => {
          if (exitInFlightRef.current) return;
          exitInFlightRef.current = true;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          const exitReason = isPreConnect
            ? 'user_cancelled'
            : isHostCall
              ? 'host_ended'
              : 'participant_left';
          // Stop camera/microphone synchronously before waiting on the network API.
          intentionalDisconnectRef.current = true;
          const cleanup = teardownCurrentRoom(exitReason);
          try {
            if (isLiveKitAvailable() && callId) {
              if (isPreConnect) {
                // FIX-015: pre-connect cancel — lets invitees see it as missed/cancelled
                await apiCancelCall(callId);
              } else if (isHostCall) {
                await apiEndCall(callId);
              } else {
                await apiLeaveCall(callId);
              }
            }
          } catch (e) {
            console.warn('[room] end/leave/cancel API error:', e);
          } finally {
            await cleanup;
            if (!screenMountedRef.current) return;
            // FIX-012: if final segments were captured, offer save before leaving.
            if (finalSegmentsRef.current.length > 0) {
              setShowSavePrompt(true);
            } else {
              leaveCallRoute();
            }
          }
        },
      },
    ]);
  }, [callId, isHost, connected, leaveCallRoute, teardownCurrentRoom]);

  // ── Group call participant management (host only) ─────────────────────────

  const handleRemoveParticipant = useCallback(async (userId: string) => {
    if (!callId) return;
    setRemovingUserId(userId);
    try {
      await removeParticipant(callId, userId);
      // Optimistic update — DB poll will confirm within 8 s
      setDbParticipants((prev) =>
        prev.map((p) => p.userId === userId ? { ...p, participantStatus: 'removed' as const } : p)
      );
    } catch (err: unknown) {
      Alert.alert('Could not remove', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setRemovingUserId(null);
    }
  }, [callId]);

  // ── FIX-014: Audio output routing ────────────────────────────────────────

  const openOutputPicker = useCallback(async () => {
    if (!isLiveKitAvailable()) return;
    try {
      const outputs = await AudioSession.getAudioOutputs();
      setAvailableOutputs(outputs);
    } catch (e) {
      console.warn('[room] getAudioOutputs error:', e);
    }
    setShowOutputPicker(true);
  }, []);

  const handleSelectOutput = useCallback(async (output: string) => {
    try {
      await AudioSession.selectAudioOutput(output);
      setCurrentOutput(output);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) {
      console.warn('[room] selectAudioOutput error:', e);
    }
    setShowOutputPicker(false);
  }, []);

  const handleAddParticipant = useCallback(async (userId: string, name: string) => {
    if (!callId) return;
    await addParticipant(callId, userId);
    // Optimistic update — DB poll will confirm/correct within 8 s
    setDbParticipants((prev) => [
      ...prev,
      {
        userId,
        fullName:          name,
        phone:             '',
        participantStatus: 'invited' as const,
        invitedAt:         new Date().toISOString(),
        joinedAt:          null,
        leftAt:            null,
      },
    ]);
  }, [callId]);

  const mm = String(Math.floor(duration / 60)).padStart(2, '0');
  const ss = String(duration % 60).padStart(2, '0');

  // ── Build participant list for the grid ──
  // In native builds: map real LiveKit remote participants
  // In Expo Go:       map mock participants for UI preview
  const displayParticipants: Participant[] = isLiveKitAvailable()
    ? remoteParticipants.map((p) => mapRemoteParticipant(p, activeSpeakerIds))
    : MOCK_PARTICIPANTS.map((p) => ({ ...p, lkParticipant: null }));

  // localTrackVersion referenced to trigger re-renders when local tracks change
  void localTrackVersion;

  // ── HOTFIX-005: permission fallback screens ───────────────────────────────
  // These render before the call UI so LiveKit never mounts without permission.
  if (permissionStatus === 'checking') {
    return (
      <View style={[styles.root, { backgroundColor: '#0B0F17' }]}>
        <StatusBar barStyle="light-content" backgroundColor="#0B0F17" />
        <View style={styles.permScreen}>
          <ActivityIndicator size="large" color="#008A44" />
          <Text style={styles.permText}>Requesting permissions…</Text>
        </View>
      </View>
    );
  }

  if (permissionStatus === 'denied') {
    return (
      <View style={[styles.root, { backgroundColor: '#0B0F17' }]}>
        <StatusBar barStyle="light-content" backgroundColor="#0B0F17" />
        <View style={styles.permScreen}>
          <Feather name="mic-off" size={44} color="#E63946" />
          <Text style={styles.permTitle}>Permissions Required</Text>
          <Text style={styles.permText}>
            Microphone and camera access are required to join a call.{'\n'}
            Please allow access and try again.
          </Text>
          <Pressable
            onPress={() => {
              initFailedRef.current = false;
              setPermissionStatus('checking');
            }}
            style={styles.permBtn}
            accessibilityRole="button"
            accessibilityLabel="Grant permissions"
          >
            <Feather name="unlock" size={16} color="#FFFFFF" />
            <Text style={styles.permBtnText}>Grant Permissions</Text>
          </Pressable>
          <Pressable
            onPress={() => { void navigateBackAfterCleanup('permissions_denied'); }}
            style={[styles.permBtn, styles.permBtnSecondary]}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Text style={[styles.permBtnText, { color: '#94A3B8' }]}>Go Back</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  // ── HOTFIX-007: render-time callId guard ──────────────────────────────────
  // The useEffect callId guard fires AFTER the first render, so navigating
  // here without a valid callId mounts the full (empty-state) call UI briefly
  // before the Alert fires. Guard synchronously at render time instead so the
  // full call tree never mounts without a real callId.
  if (!callId) {
    return (
      <View style={{ flex: 1, backgroundColor: '#0B0F17', alignItems: 'center', justifyContent: 'center', padding: 32 }}>
        <StatusBar barStyle="light-content" backgroundColor="#0B0F17" />
        <Feather name="phone-missed" size={44} color="#E63946" />
        <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginTop: 16, textAlign: 'center' }}>
          No call ID provided
        </Text>
        <Text style={{ color: '#94A3B8', fontSize: 14, marginTop: 8, textAlign: 'center', lineHeight: 21 }}>
          Please go back and try again.
        </Text>
        <Pressable
          onPress={() => { void navigateBackAfterCleanup('missing_call_id'); }}
          style={{ marginTop: 24, backgroundColor: '#008A44', borderRadius: 12, paddingHorizontal: 28, paddingVertical: 13 }}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '700' }}>Go Back</Text>
        </Pressable>
      </View>
    );
  }

  // ── Phase 10: persistent error screen ──────────────────────────────────────
  // Replaces transient Alerts so a crash during init never leaves a blank screen.
  if (initError) {
    return (
      <View style={{ flex: 1, backgroundColor: '#0B0F17', alignItems: 'center', justifyContent: 'center', padding: 32 }}>
        <StatusBar barStyle="light-content" backgroundColor="#0B0F17" />
        <Feather name="alert-triangle" size={44} color="#E63946" />
        <Text style={{ color: '#FFFFFF', fontSize: 20, fontWeight: '700', marginTop: 16, textAlign: 'center' }}>
          Unable to start call
        </Text>
        <Text style={{ color: '#94A3B8', fontSize: 14, marginTop: 8, textAlign: 'center', lineHeight: 21 }}>
          {initError.message}
        </Text>
        <Pressable
          onPress={() => {
            // Reset init state so the connect effect can re-run
            setInitError(null);
            setConnectionState('connecting');
            initFailedRef.current = false;
            isConnectingRef.current = false;
            setConnectAttempt((attempt) => attempt + 1);
          }}
          style={{ marginTop: 24, backgroundColor: '#008A44', borderRadius: 12, paddingHorizontal: 28, paddingVertical: 13, flexDirection: 'row', alignItems: 'center', gap: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Try again"
        >
          <Feather name="refresh-cw" size={16} color="#FFFFFF" />
          <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '700' }}>Try Again</Text>
        </Pressable>
        <Pressable
          onPress={() => { void navigateBackAfterCleanup('initialization_error_abandoned'); }}
          style={{ marginTop: 12, paddingVertical: 13 }}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Text style={{ color: '#94A3B8', fontSize: 15 }}>Go Back</Text>
        </Pressable>
      </View>
    );
  }

  return (
    // Belt-and-suspenders: explicit backgroundColor inline in case StyleSheet
    // registration is delayed or the sheet reference is stale on first paint.
    <View style={[styles.root, { backgroundColor: '#0B0F17' }]}>
      <StatusBar barStyle="light-content" backgroundColor="#0B0F17" />

      {/* Video grid */}
      <View style={StyleSheet.absoluteFill}>
        <ParticipantGrid
          participants={displayParticipants}
          callId={callId || undefined}
          callType={callTypeRef.current}
        />
      </View>

      {/* Phase 9: Pre-connect overlay ───────────────────────────────────────  */}
      {/* Opaque dark screen during init (getCall → token → AudioSession →     */}
      {/* room.connect). Never blank/white. Disappears on LiveKit 'connected'.  */}
      {connectionState === 'connecting' && (
        <View
          style={{ ...StyleSheet.absoluteFillObject, backgroundColor: '#0B0F17', alignItems: 'center', justifyContent: 'center', zIndex: 200 }}
          accessibilityLiveRegion="polite"
        >
          <ActivityIndicator size="large" color="#008A44" />
          <Text style={{ color: '#FFFFFF', fontSize: 20, fontWeight: '700', marginTop: 20, textAlign: 'center' }}>
            {callTypeParam === 'video' ? 'Starting video call…' : 'Starting audio call…'}
          </Text>
          <Text style={{ color: '#64748B', fontSize: 13, marginTop: 6 }}>
            Connecting to call server…
          </Text>
          <Pressable
            onPress={handleEndOrLeave}
            style={{ marginTop: 36, backgroundColor: '#1E293B', borderRadius: 12, paddingHorizontal: 28, paddingVertical: 13, flexDirection: 'row', alignItems: 'center', gap: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Cancel call"
          >
            <Feather name="phone-off" size={18} color="#E63946" />
            <Text style={{ color: '#E63946', fontSize: 15, fontWeight: '600' }}>Cancel Call</Text>
          </Pressable>
        </View>
      )}

      {/* Draggable PiP (self-view) */}
      <PipSelfView
        name={participantName}
        localVideoTrack={localVideoTrack}
        videoOff={videoOff}
        callId={callId || undefined}
        callType={callTypeRef.current}
      />

      {/* Live captions */}
      <LiveCaptionsOverlay
        visible={captions && connected}
        room={lkRoom}
        myUserId={session?.user.id ?? ''}
      />

      {/* Top HUD */}
      <SafeAreaView style={[styles.topHud, { paddingTop: topPad }]}>
        <View style={styles.topHudInner}>
          <View style={styles.roomInfo}>
            {/* FIX-014 / FIX-015: connection state badge */}
            {(() => {
              // FIX-015: derive human-readable label from LiveKit state + DB call status
              const hudLabel =
                connectionState === 'connecting'   ? 'Connecting…'   :
                connectionState === 'reconnecting' ? 'Reconnecting…'  :
                connectionState === 'failed'
                  ? (dbCallStatus === 'declined'  ? 'Call declined'  :
                     dbCallStatus === 'cancelled' ? 'Call cancelled' : 'Connection lost')
                  // connectionState === 'connected':
                  : remoteParticipants.length > 0  ? 'Live'     :
                    dbCallStatus === 'ringing'      ? 'Ringing…' : 'Calling…';

              const BASE_STYLES = {
                connecting:   { bg: '#F59E0B33', dot: '#F59E0B', text: '#F59E0B' },
                connected:    { bg: '#008A4433', dot: '#008A44', text: '#008A44' },
                reconnecting: { bg: '#F36F2133', dot: '#F36F21', text: '#F36F21' },
                failed:       { bg: '#E6394633', dot: '#E63946', text: '#E63946' },
              };
              // Declined/cancelled use slate, not failure-red
              const isDecOrCanc = connectionState === 'failed' &&
                (dbCallStatus === 'declined' || dbCallStatus === 'cancelled');
              // Calling/Ringing (connected but no remote participants yet) use amber
              const isWaiting = connectionState === 'connected' && remoteParticipants.length === 0;
              const AMBER = { bg: '#F59E0B33', dot: '#F59E0B', text: '#F59E0B' };
              const SLATE = { bg: '#64748B33', dot: '#64748B', text: '#64748B' };
              const cs = isDecOrCanc ? SLATE : isWaiting ? AMBER : BASE_STYLES[connectionState];
              return (
                <View
                  style={[styles.connBadge, { backgroundColor: cs.bg }]}
                  accessibilityLiveRegion="polite"
                  accessibilityLabel={hudLabel}
                >
                  <View style={[styles.connDot, { backgroundColor: cs.dot }]} />
                  <Text style={[styles.connText, { color: cs.text }]}>{hudLabel}</Text>
                </View>
              );
            })()}
            <Text style={styles.timer}>{mm}:{ss}</Text>
          </View>
          <View style={styles.hudRight}>
            <Text style={styles.participantCount}>
              {displayParticipants.length + 1} participants
            </Text>
            <Pressable
              onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setCaptions((c) => !c); }}
              accessibilityRole="button"
              accessibilityLabel={captions ? 'Hide live captions' : 'Show live captions'}
              accessibilityHint={captions ? 'Tap to turn off captions' : 'Tap to turn on captions'}
              accessibilityState={{ selected: captions }}
              style={[styles.captionsToggle, { backgroundColor: captions ? '#008A4433' : '#1E293B' }]}
            >
              <Feather name="type" size={14} color={captions ? '#008A44' : '#64748B'} />
              <Text style={[styles.captionsLabel, { color: captions ? '#008A44' : '#64748B' }]}>CC</Text>
            </Pressable>
          </View>
        </View>

        {/* Expo Go notice — NOT shown in native builds */}
        {!isLiveKitAvailable() && (
          <View style={styles.devBanner}>
            <Feather name="info" size={12} color="#F59E0B" />
            <Text style={styles.devBannerText}>
              Preview mode — native APK build required for live video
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
        {/* FIX-014: audio output selector */}
        <CallBarBtn
          icon={
            currentOutput === 'earpiece'  ? 'phone'      :
            currentOutput === 'bluetooth' ? 'bluetooth'  :
            currentOutput === 'headset'   ? 'headphones' : 'volume-2'
          }
          label={
            currentOutput === 'earpiece'  ? 'Earpiece' :
            currentOutput === 'bluetooth' ? 'BT Audio' :
            currentOutput === 'headset'   ? 'Headset'  : 'Speaker'
          }
          active={currentOutput !== 'earpiece'}
          accent="#3B82F6"
          onPress={openOutputPicker}
          accessibilityLabel={`Audio output: ${currentOutput ?? 'speaker'}`}
          accessibilityHint="Change audio output device"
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
          icon="users"
          label="People"
          active={showParticipants}
          accent="#008A44"
          onPress={() => setShowParticipants(true)}
          accessibilityLabel="View participants"
          accessibilityHint="Open participant list and manage group call members"
        />
        <CallBarBtn
          icon="phone-off"
          label={isHost ? 'End' : 'Leave'}
          danger
          onPress={handleEndOrLeave}
          accessibilityLabel={isHost ? 'End call' : 'Leave call'}
          accessibilityHint={isHost ? 'End this call for everyone' : 'Leave this video call'}
        />
      </View>

      {/* Collaborative notepad */}
      <CallNotepadModal visible={notepadOpen} onClose={() => setNotepadOpen(false)} />

      {/* Participant list + Add Participant (group call management) */}
      <ParticipantListSheet
        visible={showParticipants}
        onClose={() => setShowParticipants(false)}
        participants={dbParticipants}
        isHost={isHost}
        hostUserId={hostUserId}
        myUserId={session?.user.id ?? ''}
        onRemove={handleRemoveParticipant}
        onAddParticipant={() => { setShowParticipants(false); setShowAddPicker(true); }}
        removing={removingUserId}
      />
      <ContactPickerModal
        visible={showAddPicker}
        onClose={() => setShowAddPicker(false)}
        excludeUserIds={[
          session?.user.id ?? '',
          ...dbParticipants
            .filter((p) => p.participantStatus !== 'removed')
            .map((p) => p.userId),
        ]}
        onSelect={handleAddParticipant}
      />

      {/* ── FIX-014: Audio output picker ──────────────────────────────────── */}
      {showOutputPicker && (
        <Pressable
          style={styles.outputPickerScrim}
          onPress={() => setShowOutputPicker(false)}
          accessibilityLabel="Close audio output picker"
        >
          <Pressable
            style={[styles.outputPickerSheet, { backgroundColor: '#1E293B' }]}
            onPress={() => {/* swallow — keep sheet open */}}
          >
            <View style={[styles.outputPickerHandle, { backgroundColor: '#334155' }]} />
            <Text style={styles.outputPickerTitle}>Audio Output</Text>
            {availableOutputs.length === 0 ? (
              <Text style={styles.outputPickerEmpty}>No outputs detected</Text>
            ) : (
              availableOutputs.map((out) => {
                const selected = currentOutput === out;
                const icon =
                  out === 'speaker'   ? 'volume-2'  :
                  out === 'earpiece'  ? 'phone'      :
                  out === 'bluetooth' ? 'bluetooth'  : 'headphones';
                const label = out.charAt(0).toUpperCase() + out.slice(1);
                return (
                  <Pressable
                    key={out}
                    style={[styles.outputRow, selected && styles.outputRowSelected]}
                    onPress={() => handleSelectOutput(out)}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected }}
                  >
                    <Feather name={icon} size={18} color={selected ? '#008A44' : '#94A3B8'} />
                    <Text style={[styles.outputRowText, { color: selected ? '#008A44' : '#E2E8F0' }]}>
                      {label}
                    </Text>
                    {selected && <Feather name="check" size={16} color="#008A44" />}
                  </Pressable>
                );
              })
            )}
          </Pressable>
        </Pressable>
      )}

      {/* ── FIX-012: Post-call save transcript prompt ─────────────────────── */}
      <Modal
        visible={showSavePrompt}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => { /* swallow back gesture — use action buttons */ }}
      >
        <View style={styles.saveModalOverlay}>
          <View style={styles.saveModalCard}>
            {savedCallId ? (
              /* ── Success state ── */
              <>
                <Feather name="check-circle" size={44} color="#008A44" style={{ marginBottom: 12 }} />
                <Text style={styles.saveModalTitle}>Transcript saved</Text>
                <Text style={styles.saveModalBody}>
                  Your transcript has been saved and can be viewed from your profile.
                </Text>
                <Pressable
                  style={[styles.saveModalBtn, { backgroundColor: '#008A44' }]}
                  onPress={() => {
                    setShowSavePrompt(false);
                    router.push(`/transcript/${savedCallId}` as never);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="View transcript"
                >
                  <Feather name="file-text" size={16} color="#FFFFFF" />
                  <Text style={styles.saveModalBtnText}>View Transcript</Text>
                </Pressable>
                <Pressable
                  style={[styles.saveModalBtn, { backgroundColor: '#334155', marginTop: 8 }]}
                  onPress={() => { setShowSavePrompt(false); leaveCallRoute(); }}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                >
                  <Text style={[styles.saveModalBtnText, { color: '#CBD5E1' }]}>Close</Text>
                </Pressable>
              </>
            ) : (
              /* ── Save / Discard state ── */
              <>
                <Feather name="file-text" size={44} color="#008A44" style={{ marginBottom: 12 }} />
                <Text style={styles.saveModalTitle}>Save transcript?</Text>
                <Text style={styles.saveModalBody}>
                  {finalSegmentsRef.current.length} caption segment
                  {finalSegmentsRef.current.length !== 1 ? 's' : ''} captured.
                  {'\n\n'}Only final captions are saved — no audio or video is stored.
                </Text>

                {saveError ? (
                  <View style={styles.saveErrorBox}>
                    <Feather name="alert-circle" size={14} color="#E63946" />
                    <Text style={styles.saveErrorText}>{saveError}</Text>
                  </View>
                ) : null}

                <Pressable
                  style={[styles.saveModalBtn, { backgroundColor: '#008A44', opacity: savingTranscript ? 0.6 : 1 }]}
                  disabled={savingTranscript}
                  accessibilityRole="button"
                  accessibilityLabel={savingTranscript ? 'Saving transcript' : 'Save transcript'}
                  accessibilityState={{ disabled: savingTranscript }}
                  onPress={async () => {
                    if (!callId) return;
                    setSavingTranscript(true);
                    setSaveError(null);
                    try {
                      await saveTranscript(callId, finalSegmentsRef.current);
                      setSavedCallId(callId);
                    } catch (err: unknown) {
                      setSaveError(err instanceof Error ? err.message : 'Save failed. Please retry.');
                    } finally {
                      setSavingTranscript(false);
                    }
                  }}
                >
                  {savingTranscript
                    ? <ActivityIndicator size="small" color="#FFFFFF" />
                    : <Feather name="save" size={16} color="#FFFFFF" />
                  }
                  <Text style={styles.saveModalBtnText}>
                    {savingTranscript ? 'Saving…' : 'Save Transcript'}
                  </Text>
                </Pressable>

                <Pressable
                  style={[styles.saveModalBtn, { backgroundColor: '#1E293B', marginTop: 8 }]}
                  disabled={savingTranscript}
                  accessibilityRole="button"
                  accessibilityLabel="Don't save transcript"
                  accessibilityState={{ disabled: savingTranscript }}
                  onPress={() => {
                    // Clear in-memory buffer — no permanent record created (§25)
                    finalSegmentsRef.current = [];
                    seenSegmentIdsRef.current.clear();
                    setShowSavePrompt(false);
                    leaveCallRoute();
                  }}
                >
                  <Text style={[styles.saveModalBtnText, { color: '#94A3B8' }]}>
                    Don't Save
                  </Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B0F17' },

  // Tiles
  tile:           { backgroundColor: '#1E293B', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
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
  // 5+ participant scrollable grid
  gridFivePlus:    { flexDirection: 'row', flexWrap: 'wrap', paddingBottom: 100 },
  tileFivePlus:    { width: '50%', height: SH * 0.3, borderRadius: 12, padding: 1 },
  emptyGrid:       { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  emptyGridText:   { color: '#475569', fontSize: 14 },

  // HOTFIX-005: permission gate screens
  permScreen: {
    flex: 1,
    alignItems:     'center',
    justifyContent: 'center',
    paddingHorizontal: 36,
    gap: 16,
  },
  permTitle: {
    color:      '#FFFFFF',
    fontSize:   20,
    fontWeight: '700',
    textAlign:  'center',
  },
  permText: {
    color:      '#94A3B8',
    fontSize:   14,
    lineHeight: 21,
    textAlign:  'center',
  },
  permBtn: {
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'center',
    gap:            8,
    backgroundColor: '#008A44',
    borderRadius:    12,
    paddingHorizontal: 28,
    paddingVertical:   13,
    minWidth: 220,
    marginTop: 4,
  },
  permBtnText: {
    color:      '#FFFFFF',
    fontSize:   15,
    fontWeight: '700',
  },
  permBtnSecondary: {
    backgroundColor: '#1E293B',
  },

  // PiP
  pip:           { position: 'absolute', width: 90, zIndex: 250, gap: 4 },
  pipAvatar:     { width: 90, height: 120, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#008A44', overflow: 'hidden' },
  pipAvatarText: { color: '#FFFFFF', fontSize: 28, fontWeight: '800' },
  pipLabel:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, backgroundColor: 'rgba(15,23,42,0.75)', borderRadius: 6, paddingVertical: 3 },
  pipName:       { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },

  // Top HUD
  topHud:           { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, paddingHorizontal: 12, gap: 6 },
  topHudInner:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roomInfo:         { flexDirection: 'row', alignItems: 'center', gap: 10 },
  connBadge:        { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
  connDot:          { width: 6, height: 6, borderRadius: 3 },
  connText:         { fontSize: 11, fontWeight: '700' },
  timer:            { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  hudRight:         { flexDirection: 'row', alignItems: 'center', gap: 8 },
  participantCount: { color: '#94A3B8', fontSize: 11 },
  captionsToggle:   { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
  captionsLabel:    { fontSize: 11, fontWeight: '700' },
  devBanner:        { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#F59E0B22', borderRadius: 8, padding: 8 },
  devBannerText:    { color: '#F59E0B', fontSize: 11, flex: 1 },

  // Call bar
  callBar:     { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-around', paddingHorizontal: 8, paddingTop: 12, backgroundColor: 'rgba(15,23,42,0.9)', zIndex: 10 },
  callBarBtn:  { alignItems: 'center', justifyContent: 'center', width: 60, height: 60, borderRadius: 30, gap: 3 },
  callBarLabel:{ fontSize: 9, fontWeight: '600' },

  // FIX-014: audio output picker
  outputPickerScrim:  { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end', zIndex: 50 },
  outputPickerSheet:  { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32, gap: 4 },
  outputPickerHandle: { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 12 },
  outputPickerTitle:  { color: '#FFFFFF', fontSize: 16, fontWeight: '700', marginBottom: 8 },
  outputPickerEmpty:  { color: '#64748B', fontSize: 14, textAlign: 'center', paddingVertical: 16 },
  outputRow:          { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, paddingHorizontal: 10, borderRadius: 10 },
  outputRowSelected:  { backgroundColor: '#008A4418' },
  outputRowText:      { fontSize: 15, fontWeight: '600', flex: 1 },

  // FIX-012: save transcript modal
  saveModalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.82)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  saveModalCard:    { width: '100%', maxWidth: 360, backgroundColor: '#1E293B', borderRadius: 20, padding: 28, alignItems: 'center' },
  saveModalTitle:   { color: '#FFFFFF', fontSize: 20, fontWeight: '700', marginBottom: 10, textAlign: 'center' },
  saveModalBody:    { color: '#94A3B8', fontSize: 14, lineHeight: 20, textAlign: 'center', marginBottom: 20 },
  saveModalBtn:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', paddingVertical: 14, borderRadius: 12 },
  saveModalBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  saveErrorBox:     { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: '#E6394622', borderRadius: 8, padding: 10, marginBottom: 14, width: '100%' },
  saveErrorText:    { color: '#E63946', fontSize: 13, flex: 1 },
});

// ─── Default export — wrapped with Error Boundary ─────────────────────────────
//
// expo-router picks up the default export from this file. Wrapping here (rather
// than inside CallRoomScreen) keeps hook ordering stable and ensures the boundary
// catches both initial-render and update-phase throws from the entire call tree.
export default function CallRoomScreenWithBoundary() {
  return (
    <CallRoomErrorBoundary>
      <CallRoomScreen />
    </CallRoomErrorBoundary>
  );
}
