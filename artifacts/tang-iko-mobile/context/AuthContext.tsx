import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AuthSession,
  clearAuthSession,
  getAuthSession,
  saveAuthSession,
} from '@/services/authStorage';
import { configureApiClient } from '@/services/apiClient';

interface AuthContextValue {
  session: AuthSession | null;
  isLoading: boolean;
  saveSession: (session: AuthSession) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isUsableStoredSession(session: AuthSession | null): session is AuthSession {
  return Boolean(
    session?.accessToken.trim() &&
    session.refreshToken.trim() &&
    session.user.id,
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Stable ref so apiClient.getSession() always reads the latest session value
  // without a stale closure. Updated immediately in saveSession/signOut so that
  // any API call made in the same tick sees the fresh tokens.
  const sessionRef = useRef<AuthSession | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const storedSession = await getAuthSession();
        const s = isUsableStoredSession(storedSession) ? storedSession : null;

        // Do not let a partial/corrupted value in persistent web storage route
        // around the real OTP flow on a future launch.
        if (storedSession && !s) {
          await clearAuthSession();
        }

        sessionRef.current = s;
        setSession(s);
      } catch (err) {
        console.warn('[AuthContext] Session read failed, defaulting to signed-out:', err);
        sessionRef.current = null;
        setSession(null);
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const saveSession = useCallback(async (s: AuthSession) => {
    // Update ref immediately so any subsequent API call in the same tick
    // (e.g. the retry in authedFetch) uses the fresh access token.
    sessionRef.current = s;
    await saveAuthSession(s);
    setSession(s);
  }, []);

  const signOut = useCallback(async () => {
    sessionRef.current = null;
    await clearAuthSession();
    setSession(null);
  }, []);

  // Wire the shared API client once. saveSession and signOut are stable
  // (useCallback with no deps), so this effect runs exactly once on mount.
  useEffect(() => {
    configureApiClient({
      getSession:  () => sessionRef.current,
      saveSession,
      signOut,
    });
  }, [saveSession, signOut]);

  return (
    <AuthContext.Provider value={{ session, isLoading, saveSession, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
