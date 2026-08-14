import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { User } from '@/types';

const AUTH_KEY = '@tangiko_user';

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  signIn: (username: string, displayName: string) => Promise<void>;
  signOut: () => Promise<void>;
  updateProfile: (updates: Partial<User>) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const DEFAULT_USER: User = {
  id: Date.now().toString() + Math.random().toString(36).substr(2, 9),
  username: 'tangiko_user',
  displayName: 'TangIKO User',
  bio: 'Welcome to TangIKO 🎙️',
  followers: 0,
  following: 0,
  totalStreams: 0,
  isLive: false,
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    AsyncStorage.getItem(AUTH_KEY)
      .then((json) => {
        if (json) setUser(JSON.parse(json));
      })
      .finally(() => setIsLoading(false));
  }, []);

  const signIn = useCallback(
    async (username: string, displayName: string) => {
      const newUser: User = {
        ...DEFAULT_USER,
        id: Date.now().toString() + Math.random().toString(36).substr(2, 9),
        username,
        displayName,
      };
      await AsyncStorage.setItem(AUTH_KEY, JSON.stringify(newUser));
      setUser(newUser);
    },
    []
  );

  const signOut = useCallback(async () => {
    await AsyncStorage.removeItem(AUTH_KEY);
    setUser(null);
  }, []);

  const updateProfile = useCallback(
    async (updates: Partial<User>) => {
      if (!user) return;
      const updated = { ...user, ...updates };
      await AsyncStorage.setItem(AUTH_KEY, JSON.stringify(updated));
      setUser(updated);
    },
    [user]
  );

  return (
    <AuthContext.Provider value={{ user, isLoading, signIn, signOut, updateProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
