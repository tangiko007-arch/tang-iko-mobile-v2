import React, { useEffect } from 'react';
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

// Hold the splash screen until both fonts AND the auth session check are done.
// Guard against environments where the native splash module isn't ready yet
// (e.g. some Android cold-start conditions) — a throw here would crash the app
// before any UI renders, with no React error boundary to catch it.
try {
  SplashScreen.preventAutoHideAsync();
} catch (e) {
  // Non-fatal: the splash will auto-hide on its own timeout.
}

const queryClient = new QueryClient();

/**
 * SplashGate — lives inside the AuthProvider so it can read auth state.
 * Hides the splash screen only when BOTH conditions are met:
 *   1. Fonts have loaded (or errored)
 *   2. The SecureStore session check has completed (isLoading === false)
 */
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
      // hideAsync() can throw if the splash was already dismissed (e.g. OS
      // timeout) or if the native module is unavailable — catch both silently.
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsReady, authLoading]);

  return <>{children}</>;
}

/**
 * AuthGate — watches session state and redirects to the correct route.
 *
 * Rules:
 *  • No session              → /auth/phone-login
 *  • Interpreter + pending   → /auth/pending-approval
 *  • Otherwise               → /(tabs)
 */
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
      // Not authenticated → phone login
      if (!inAuth) {
        router.replace('/auth/phone-login');
      }
    } else if (
      session.user.role === 'interpreter' &&
      session.user.approvalStatus === 'pending_approval'
    ) {
      // Interpreter awaiting admin approval
      if (!(inAuth && segments[1] === 'pending-approval')) {
        router.replace('/auth/pending-approval');
      }
    } else {
      // Authenticated and approved → main app
      if (!inTabs && !inRoom && !inCall && !inAdmin) {
        router.replace('/(tabs)');
      }
    }
  }, [session, isLoading, segments]);

  return <>{children}</>;
}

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
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="room/[id]"
          options={{ headerShown: false, animation: 'slide_from_bottom' }}
        />
        {/* Auth flow */}
        <Stack.Screen name="auth/phone-login" options={{ headerShown: false }} />
        <Stack.Screen name="auth/verify-otp" options={{ headerShown: false }} />
        <Stack.Screen name="auth/role-selection" options={{ headerShown: false }} />
        <Stack.Screen name="auth/pending-approval" options={{ headerShown: false }} />
        {/* Call room */}
        <Stack.Screen
          name="call/room"
          options={{ headerShown: false, animation: 'slide_from_bottom' }}
        />
        {/* Admin */}
        <Stack.Screen
          name="admin/interpreters"
          options={{ headerShown: false, animation: 'slide_from_right' }}
        />
      </Stack>
    </AuthGate>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  const fontsReady = fontsLoaded || !!fontError;

  // Render nothing until fonts resolve — keeps the splash visible.
  // SplashGate (inside AuthProvider) will call hideAsync() once auth
  // session check also completes, preventing any flash of un-styled UI.
  if (!fontsReady) return null;

  return (
    <SafeAreaProvider>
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
