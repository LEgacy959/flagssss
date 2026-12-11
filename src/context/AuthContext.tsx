import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from '../lib/supabase';
import * as authService from '../services/authService';

interface AuthContextValue {
  enabled: boolean;
  loading: boolean;
  user: User | null;
  session: Session | null;
  error: string | null;
  clearError: () => void;
  signIn: typeof authService.signIn;
  signUp: typeof authService.signUp;
  signOut: typeof authService.signOut;
  sendPasswordReset: typeof authService.sendPasswordReset;
  updatePassword: typeof authService.updatePassword;
  resendVerification: typeof authService.resendVerification;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [error, setError] = useState<string | null>(null);
  const authEventVersion = useRef(0);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let active = true;
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      authEventVersion.current += 1;
      setSession(nextSession);
      setLoading(false);
      setError(null);
    });

    const initialEventVersion = authEventVersion.current;
    void supabase.auth.getSession().then(({ data: result, error: sessionError }) => {
      if (!active || authEventVersion.current !== initialEventVersion) return;
      if (sessionError) setError(sessionError.message);
      setSession(result.session);
      setLoading(false);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const clearError = useCallback(() => setError(null), []);
  const value = useMemo<AuthContextValue>(
    () => ({
      enabled: supabaseConfigured,
      loading,
      user: session?.user ?? null,
      session,
      error,
      clearError,
      signIn: authService.signIn,
      signUp: authService.signUp,
      signOut: authService.signOut,
      sendPasswordReset: authService.sendPasswordReset,
      updatePassword: authService.updatePassword,
      resendVerification: authService.resendVerification,
    }),
    [loading, session, error, clearError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider fehlt');
  return value;
}
