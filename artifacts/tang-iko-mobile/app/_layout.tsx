// ─── LiveKit globals ──────────────────────────────────────────────────────────
// Platform-split module resolution: Metro picks liveKitGlobals.native.ts on
// Android/iOS and liveKitGlobals.web.ts on Expo Web / Replit preview.
// The web variant is a deliberate no-op — @livekit/react-native-webrtc never
// enters the web bundle, so requireNativeComponent is never called there.
import { initializeLiveKitGlobals } from '@/services/liveKitGlobals';
initializeLiveKitGlobals();

// ─── PWA bootstrap (web only) ─────────────────────────────────────────────────
// Register immediately so the current build's precache can finish while the
// first page is open. Runs only in browser environments; tree-shaken on native.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((err) => {
    console.warn('[PWA] Service worker registration failed:', err);
  });
}

import React, { Component, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppGestureRoot } from '@/components/AppGestureRoot';
import { AppKeyboardProvider } from '@/components/AppKeyboardProvider';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { PwaInstallPrompt } from '@/components/PwaInstallPrompt';
import { router, Stack, useRouter, useSegments } from 'expo-router';
import Head from 'expo-router/head';
import * as SplashScreen from 'expo-splash-screen';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider, useTheme } from '@/context/ThemeContext';
import {
  setupNotificationChannel,
  requestNotificationPermissions,
  registerPushToken,
  addIncomingCallListener,
  addNotificationResponseListener,
} from '@/services/notificationService';
import { triggerDashboardRefresh } from '@/services/dashboardRefreshBus';
import { triggerBookingRefresh }   from '@/services/bookingRefreshBus';
import {
  initializeDiagnostics,
  recordDiagnosticCheckpoint,
} from '@/services/diagnosticLogger';
import type { AppStateStatus } from 'react-native';

// ─── Splash screen: guard at module level ─────────────────────────────────────
// Called before any React renders, so no error boundary can catch a throw here.
// Some Android cold-start conditions (incomplete native bridge init) cause this
// to throw — wrap it so the process doesn't terminate before the first frame.
try {
  SplashScreen.preventAutoHideAsync();
} catch {
  // Non-fatal: the OS will auto-dismiss the splash on its own timeout.
}

// ─── Root error boundary ──────────────────────────────────────────────────────
// OUTERMOST boundary — wraps the entire default export.
// Uses ONLY primitive React Native components (zero third-party deps) so it
// cannot itself crash. Catches anything that escapes the provider tree.
type RootErrorState = { crashed: boolean; error: Error | null };

class RootErrorBoundary extends Component<
  { children: React.ReactNode },
  RootErrorState
> {
  state: RootErrorState = { crashed: false, error: null };

  static getDerivedStateFromError(error: Error): RootErrorState {
    return { crashed: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[RootErrorBoundary] Caught crash:', error.message);
    console.error('[RootErrorBoundary] Component stack:', info.componentStack);
  }

  render() {
    if (!this.state.crashed) return this.props.children;

    return (
      <View style={rootErrStyles.container}>
        <ActivityIndicator size="large" color="#008A44" style={rootErrStyles.spinner} />
        <Text style={rootErrStyles.brand}>Tang Ikô</Text>
        <Text style={rootErrStyles.heading}>Restoring session…</Text>
        <Text style={rootErrStyles.sub}>
          Please wait. If this takes more than a few seconds, restart the app.
        </Text>
        {__DEV__ && this.state.error ? (
          <Text style={rootErrStyles.devError}>
            {this.state.error.message}
          </Text>
        ) : null}
      </View>
    );
  }
}

const rootErrStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  spinner: { marginBottom: 24 },
  brand: {
    color: '#008A44',
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 8,
  },
  heading: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 12,
    textAlign: 'center',
  },
  sub: {
    color: '#64748B',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  devError: {
    marginTop: 24,
    color: '#F36F21',
    fontSize: 11,
    fontFamily: 'monospace',
    textAlign: 'left',
    alignSelf: 'stretch',
    backgroundColor: '#1E293B',
    padding: 12,
    borderRadius: 8,
  },
});

// ─── Query client ─────────────────────────────────────────────────────────────
const queryClient = new QueryClient();

// ─── SplashGate ───────────────────────────────────────────────────────────────
// Lives INSIDE AuthProvider so it can read auth state.
// Hides the native splash only after the auth session check completes.
function SplashGate({ children }: { children: React.ReactNode }) {
  const { isLoading: authLoading } = useAuth();

  useEffect(() => {
    if (!authLoading) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [authLoading]);

  return <>{children}</>;
}

// ─── AuthGate ─────────────────────────────────────────────────────────────────
function AuthGate({ children }: { children: React.ReactNode }) {
  const { session, isLoading } = useAuth();
  const router = useRouter();
  const segments = useSegments();
  const hasUsableSession = Boolean(
    session?.accessToken &&
    session.refreshToken &&
    session.user.id,
  );

  useEffect(() => {
    if (isLoading) return;

    const inAuth            = segments[0] === 'auth';
    const inTabs            = segments[0] === '(tabs)';
    const inRoom            = segments[0] === 'room';
    const inCall            = segments[0] === 'call';
    const inAdmin           = segments[0] === 'admin';
    const inBooking         = segments[0] === 'book-interpreter';
    const inIncomingCall    = segments[0] === 'incoming-call';
    const inFindInterpreter = segments[0] === 'find-interpreter';
    const inCallDiagnostics = segments[0] === 'call-diagnostics';

    if (!session || !hasUsableSession) {
      if (!inAuth) router.replace('/auth/phone-login');
    } else if (
      session.user.role === 'interpreter' &&
      session.user.approvalStatus === 'pending_approval'
    ) {
      if (!(inAuth && (segments as readonly string[])[1] === 'pending-approval')) {
        router.replace('/auth/pending-approval');
      }
    } else {
      if (!inTabs && !inRoom && !inCall && !inAdmin && !inBooking && !inIncomingCall && !inFindInterpreter && !inCallDiagnostics) {
        router.replace('/(tabs)');
      }
    }
  }, [hasUsableSession, session, isLoading, segments]);

  return <>{children}</>;
}

// ─── NotificationGate ─────────────────────────────────────────────────────────
// Requests push-notification permission, registers the device FCM token, and
// sets up foreground / background-tap notification listeners.
// Renders nothing — purely side-effect logic.
// Must live inside AuthProvider so it can read the session.
function NotificationGate() {
  const { session } = useAuth();
  const tokenRef    = useRef<string | null>(null);
  // Track the callId currently displayed to deduplicate rapid FCM re-delivers.
  const shownCallId = useRef<string | null>(null);

  // ── One-time setup: channel + permission + token registration ──────────────
  useEffect(() => {
    if (!session) return;

    (async () => {
      try {
        await setupNotificationChannel();
        const perm = await requestNotificationPermissions();
        if (perm !== 'granted') {
          console.warn('[NotificationGate] notification permission denied');
          return;
        }
        const token = await registerPushToken();
        tokenRef.current = token;
      } catch (err) {
        console.warn('[NotificationGate] setup error:', err);
      }
    })();
  // Re-run only when the user session changes (login / logout)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  // ── Foreground listener ────────────────────────────────────────────────────
  useEffect(() => {
    const sub = addIncomingCallListener((data) => {
      if (data.type === 'incoming_call' && data.callId) {
        // Deduplicate: same callId already being displayed
        if (shownCallId.current === data.callId) return;
        shownCallId.current = data.callId;
        router.push({ pathname: '/incoming-call', params: { callId: data.callId } });
      }
      if (data.type === 'call_cancelled' && data.callId) {
        // If the incoming-call screen is showing this call, go back
        if (shownCallId.current === data.callId) {
          shownCallId.current = null;
          router.back();
        }
      }

      // FIX-016 — Emergency dispatch notification handlers
      if (data.type === 'emergency_matched' && data.callId) {
        // Requester: interpreter accepted — navigate directly to call room.
        // golive.tsx polling is a fallback; FCM gets here faster.
        router.push({ pathname: '/call/room', params: { callId: data.callId } });
      }
      // FIX-017 — FCM refresh: signal interpreter dashboard to re-fetch offers
      if (
        data.type === 'emergency_request' ||
        data.type === 'emergency_taken'   ||
        data.type === 'emergency_cancelled'
      ) {
        triggerDashboardRefresh();
      }

      // FIX-021/022 — Booking FCM: refresh interpreter schedule and requester bookings
      if (
        data.type === 'booking_request'     ||
        data.type === 'booking_accepted'    ||
        data.type === 'booking_rejected'    ||
        data.type === 'booking_cancelled'   ||
        data.type === 'booking_rescheduled'
      ) {
        triggerBookingRefresh();
      }
    });
    return () => sub.remove();
  }, []);

  // ── Background / terminated tap listener ──────────────────────────────────
  useEffect(() => {
    const sub = addNotificationResponseListener((data) => {
      if (data.type === 'incoming_call' && data.callId) {
        if (shownCallId.current === data.callId) return;
        shownCallId.current = data.callId;
        router.push({ pathname: '/incoming-call', params: { callId: data.callId } });
      }
      // FIX-016: tapping an emergency_matched notification opens the call room
      if (data.type === 'emergency_matched' && data.callId) {
        router.push({ pathname: '/call/room', params: { callId: data.callId } });
      }
    });
    return () => sub.remove();
  }, []);

  return null;
}

// ─── Navigator ────────────────────────────────────────────────────────────────
function RootLayoutNav() {
  const { colors } = useTheme();
  return (
    <AuthGate>
      <Stack
        screenOptions={{
          headerBackTitle: 'Back',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)"                options={{ headerShown: false }} />
        <Stack.Screen name="room/[id]"             options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        <Stack.Screen name="auth/phone-login"      options={{ headerShown: false }} />
        <Stack.Screen name="auth/verify-otp"       options={{ headerShown: false }} />
        <Stack.Screen name="auth/role-selection"   options={{ headerShown: false }} />
        <Stack.Screen name="auth/pending-approval" options={{ headerShown: false }} />
        <Stack.Screen name="call/room"             options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        <Stack.Screen name="admin/interpreters"    options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="book-interpreter"      options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="find-interpreter"      options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="incoming-call"         options={{ headerShown: false, animation: 'slide_from_bottom', gestureEnabled: false }} />
        <Stack.Screen name="call-diagnostics"      options={{ headerShown: false, animation: 'slide_from_right' }} />
      </Stack>
    </AuthGate>
  );
}

// ─── DiagnosticsGate ──────────────────────────────────────────────────────────
// Initializes diagnostics after the first committed frame and handles
// AppState-based background/foreground lifecycle checkpoints.
// Renders nothing — purely side-effect logic.
function DiagnosticsGate() {
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    // Initialize diagnostics (detects previous interrupted session)
    initializeDiagnostics().catch(() => {});

    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;

      if (nextState === 'background' || nextState === 'inactive') {
        // Background/inactive is routine and not a reliable clean-exit signal.
        // Keep the process session unfinished so a later cold start can detect
        // that the previous JavaScript process ended.
        recordDiagnosticCheckpoint('APP_STATE_BACKGROUND', {
          screen: '_layout',
          metadata: { prevState: prev, nextState },
        }).catch(() => {});
      } else if (nextState === 'active' && (prev === 'background' || prev === 'inactive')) {
        recordDiagnosticCheckpoint('APP_STATE_FOREGROUND_RESUME', {
          screen: '_layout',
          metadata: { prevState: prev },
        }).catch(() => {});
      }
    });

    return () => {
      subscription.remove();
      // React unmount also happens during development reloads, so it is not a
      // trustworthy clean process-termination boundary.
      void recordDiagnosticCheckpoint('APP_UNMOUNT', { screen: '_layout' });
    };
  }, []);

  return null;
}

// ─── Web mobile shell ──────────────────────────────────────────────────────────
// Keep the web experience faithful to the phone-first native product. On
// desktop, the app sits in a centered handset-width frame; on small screens
// and native platforms it remains full-bleed.
function WebMobileShell({ children }: { children: React.ReactNode }) {
  const { width } = useWindowDimensions();
  const isWideWeb = Platform.OS === 'web' && width > 500;

  if (Platform.OS !== 'web') return <>{children}</>;

  return (
    <View style={shellStyles.stage}>
      <View style={[shellStyles.frame, isWideWeb && shellStyles.desktopFrame]}>
        {children}
      </View>
    </View>
  );
}

// ─── RootLayoutInner ──────────────────────────────────────────────────────────
// Hermes safeguard: on Android release builds Hermes must see a committed,
// non-null View tree on FRAME 1 before any async work runs. If the root
// returns null or throws during the first synchronous render pass, the native
// Activity has no root view and silently terminates.
//
// Strategy:
//   Frame 1  → SafeAreaProvider (solid #0F172A) + lightweight spinner View.
//              Hermes commits this to the native side immediately; the process
//              is "alive" from the OS perspective.
//   Frame 2+ → requestAnimationFrame fires, frameReady flips true, full
//              provider tree mounts (QueryClient → Theme → Auth → Navigator).
//
// No native module runs on frame 1 — SecureStore, Reanimated worklets, and
// Gesture Handler are all deferred until the full tree mounts on frame 2+.
function RootLayoutInner() {
  const [frameReady, setFrameReady] = useState(false);

  useEffect(() => {
    // rAF fires after the first paint is committed to the native compositor.
    // This is the earliest safe moment to mount heavy provider subtrees.
    const id = requestAnimationFrame(() => setFrameReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    // SafeAreaProvider always renders on frame 1 with the brand background.
    // This guarantees a valid, committed View exists before any async work.
    <SafeAreaProvider style={innerStyles.root}>
      <WebMobileShell>
        {!frameReady ? (
          // Frame 1 placeholder — pure RN primitives, zero native-module deps.
          <View style={innerStyles.loading}>
            <ActivityIndicator size="large" color="#008A44" />
          </View>
        ) : (
          // Frame 2+ — full provider tree.
          <ErrorBoundary>
            <QueryClientProvider client={queryClient}>
              <ThemeProvider>
                <AuthProvider>
                  <SplashGate>
                    <AppGestureRoot style={innerStyles.flex}>
                      <AppKeyboardProvider>
                        {/* DiagnosticsGate initializes persistent diagnostics — renders null */}
                        <DiagnosticsGate />
                        {/* NotificationGate sets up FCM listeners — renders null */}
                        <NotificationGate />
                        <RootLayoutNav />
                      </AppKeyboardProvider>
                    </AppGestureRoot>
                  </SplashGate>
                </AuthProvider>
              </ThemeProvider>
            </QueryClientProvider>
          </ErrorBoundary>
        )}
      </WebMobileShell>
      <PwaInstallPrompt />
    </SafeAreaProvider>
  );
}

const innerStyles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  loading: {
    flex: 1,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1 },
});

const shellStyles = StyleSheet.create({
  stage: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    backgroundColor: '#E2E8F0',
  },
  frame: {
    flex: 1,
    width: '100%',
    backgroundColor: '#0F172A',
  },
  desktopFrame: {
    maxWidth: 430,
    minHeight: 844,
    height: '100%',
    borderRadius: 24,
    overflow: 'hidden',
    // boxShadow is supported by React Native Web and intentionally kept in a
    // web-only style object so native renderers never receive CSS values.
    boxShadow: '0 20px 40px rgba(0,0,0,0.15)',
  } as any,
});

// ─── Default export ───────────────────────────────────────────────────────────
export default function RootLayout() {
  return (
    <RootErrorBoundary>
      {/* Metro's dev HTML is runtime-rendered, so retain these tags for preview. */}
      {Platform.OS === 'web' && (
        <Head>
          <link rel="manifest" href="/manifest.webmanifest" />
          <meta
            name="viewport"
            content="width=device-width, initial-scale=1, viewport-fit=cover"
          />
          <meta name="mobile-web-app-capable" content="yes" />
          <meta name="apple-mobile-web-app-capable" content="yes" />
          <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
          <meta name="apple-mobile-web-app-title" content="TangIkô" />
          <meta name="theme-color" content="#0F172A" />
          <link rel="icon" type="image/png" sizes="192x192" href="/icon-192-maskable.png" />
          <link rel="icon" type="image/png" sizes="512x512" href="/icon-512-maskable.png" />
          <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        </Head>
      )}
      <RootLayoutInner />
    </RootErrorBoundary>
  );
}
