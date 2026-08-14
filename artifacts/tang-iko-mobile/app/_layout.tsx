import React, { Component, useEffect } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider, useTheme } from '@/context/ThemeContext';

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
// This is the OUTERMOST boundary — it wraps the default export itself.
// It uses ONLY primitive React Native components (no third-party deps) so it
// cannot itself crash. It catches anything that escapes the provider tree,
// including errors thrown during font loading, provider init, or cold boot.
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
    // Log for crash reporting / debugging — safe to extend with Sentry etc.
    console.error('[RootErrorBoundary] Caught crash:', error.message);
    console.error('[RootErrorBoundary] Component stack:', info.componentStack);
  }

  render() {
    if (!this.state.crashed) return this.props.children;

    // Fallback UI — zero library deps, renders even if providers are broken.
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
// Hides splash only when BOTH fonts AND the SecureStore session check are done.
function SplashGate({
  fontsReady,
  children,
}: {
  fontsReady: boolean;
  children: React.ReactNode;
}) {
  const { isLoading: authLoading } = useAuth();

  useEffect(() => {
    if (fontsReady && !authLoading) {
      // hideAsync() can throw if the splash was already dismissed (OS timeout)
      // or if the native module is unavailable — catch both silently.
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsReady, authLoading]);

  return <>{children}</>;
}

// ─── AuthGate ─────────────────────────────────────────────────────────────────
// Watches session state and redirects to the correct route.
//
// Rules:
//  • No session              → /auth/phone-login
//  • Interpreter + pending   → /auth/pending-approval
//  • Otherwise               → /(tabs)
function AuthGate({ children }: { children: React.ReactNode }) {
  const { session, isLoading } = useAuth();
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    if (isLoading) return;

    const inAuth  = segments[0] === 'auth';
    const inTabs  = segments[0] === '(tabs)';
    const inRoom  = segments[0] === 'room';
    const inCall  = segments[0] === 'call';
    const inAdmin = segments[0] === 'admin';

    if (!session) {
      if (!inAuth) router.replace('/auth/phone-login');
    } else if (
      session.user.role === 'interpreter' &&
      session.user.approvalStatus === 'pending_approval'
    ) {
      if (!(inAuth && segments[1] === 'pending-approval')) {
        router.replace('/auth/pending-approval');
      }
    } else {
      if (!inTabs && !inRoom && !inCall && !inAdmin) {
        router.replace('/(tabs)');
      }
    }
  }, [session, isLoading, segments]);

  return <>{children}</>;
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
        {/* Main app */}
        <Stack.Screen name="(tabs)"    options={{ headerShown: false }} />
        <Stack.Screen name="room/[id]" options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        {/* Auth flow */}
        <Stack.Screen name="auth/phone-login"      options={{ headerShown: false }} />
        <Stack.Screen name="auth/verify-otp"       options={{ headerShown: false }} />
        <Stack.Screen name="auth/role-selection"   options={{ headerShown: false }} />
        <Stack.Screen name="auth/pending-approval" options={{ headerShown: false }} />
        {/* Call room */}
        <Stack.Screen name="call/room"             options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        {/* Admin */}
        <Stack.Screen name="admin/interpreters"    options={{ headerShown: false, animation: 'slide_from_right' }} />
      </Stack>
    </AuthGate>
  );
}

// ─── Inner layout ─────────────────────────────────────────────────────────────
// Handles font loading and renders the full provider tree.
// Returns null while fonts are loading — keeps the native splash screen visible.
function RootLayoutInner() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  const fontsReady = fontsLoaded || !!fontError;

  if (!fontsReady) return null;

  return (
    <SafeAreaProvider>
      {/*
        Second-level ErrorBoundary: catches errors inside the provider tree
        and shows the full ErrorFallback UI (with "Try Again" / dev stack).
        RootErrorBoundary above this catches anything that escapes this level.
      */}
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AuthProvider>
              <SplashGate fontsReady={fontsReady}>
                <GestureHandlerRootView>
                  <KeyboardProvider>
                    <RootLayoutNav />
                  </KeyboardProvider>
                </GestureHandlerRootView>
              </SplashGate>
            </AuthProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

// ─── Default export ───────────────────────────────────────────────────────────
// RootErrorBoundary is the outermost shell — it wraps the entire app so even
// failures in font loading, SafeAreaProvider, or provider init are caught.
export default function RootLayout() {
  return (
    <RootErrorBoundary>
      <RootLayoutInner />
    </RootErrorBoundary>
  );
}
