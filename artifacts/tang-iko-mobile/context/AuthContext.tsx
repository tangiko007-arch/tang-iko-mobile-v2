import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  AuthSession,
  clearAuthSession,
  getAuthSession,
  saveAuthSession,
} from '@/services/authStorage';

interface AuthContextValue {
  session: AuthSession | null;
  isLoading: boolean;
  saveSession: (session: AuthSession) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Wrap the entire boot sequence so a native storage error (e.g. SecureStore
    // not available in a certain build environment) never produces an unhandled
    // promise rejection that crashes the root component.
    (async () => {
      try {
        const s = await getAuthSession();
        setSession(s);
      } catch (err) {
        // Storage unavailable or corrupt — treat as signed-out, not a crash.
        console.warn('[AuthContext] Session read failed, defaulting to signed-out:', err);
        setSession(null);
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const saveSession = useCallback(async (s: AuthSession) => {
    await saveAuthSession(s);
    setSession(s);
  }, []);

  const signOut = useCallback(async () => {
    await clearAuthSession();
    setSession(null);
  }, []);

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
