import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { AccountProgress, AccountRun, emptyProfile, profileFromAccount } from '../lib/accountProgress';
import { features } from '../lib/features';
import type { Profile } from '../lib/storage';
import { supabaseConfigured } from '../lib/supabase';
import { fetchAccountProgress } from '../services/accountXpService';
import { useStore } from '../store/StoreContext';

export interface AccountXpState {
  /** off: guest, anonymous account or no backend. No XP, level or progress exist then. */
  status: 'off' | 'loading' | 'ready' | 'error';
  totalXp: number | null;
  /** Server-side progress of the signed-in regular account; null when unavailable. */
  progress: AccountProgress | null;
  history: AccountRun[];
  /** Reloads the account progress from the server; resolves to null when unavailable. */
  refresh: () => Promise<AccountProgress | null>;
}

const OFF: AccountXpState = { status: 'off', totalXp: null, progress: null, history: [], refresh: async () => null };
const AccountXpContext = createContext<AccountXpState | null>(null);

interface Loaded {
  userId: string | null;
  status: AccountXpState['status'];
  progress: AccountProgress | null;
  history: AccountRun[];
}

export function AccountXpProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const accountId = features.accountXp && supabaseConfigured && !loading && user && !user.is_anonymous ? user.id : null;
  const [state, setState] = useState<Loaded>({ userId: null, status: 'off', progress: null, history: [] });
  const latestRequest = useRef(0);
  const currentAccount = useRef(accountId);
  currentAccount.current = accountId;

  const load = useCallback(async (userId: string): Promise<AccountProgress | null> => {
    const request = ++latestRequest.current;
    // Keep showing the same account's data while it reloads; never another account's.
    setState((previous) => (previous.userId === userId
      ? { ...previous, status: 'loading' }
      : { userId, status: 'loading', progress: null, history: [] }));
    try {
      const { progress, history } = await fetchAccountProgress(userId);
      if (request !== latestRequest.current || currentAccount.current !== userId) return null;
      setState({ userId, status: 'ready', progress, history });
      return progress;
    } catch {
      if (request !== latestRequest.current || currentAccount.current !== userId) return null;
      setState({ userId, status: 'error', progress: null, history: [] });
      return null;
    }
  }, []);

  useEffect(() => {
    if (!accountId) {
      latestRequest.current += 1;
      setState({ userId: null, status: 'off', progress: null, history: [] });
      return;
    }
    void load(accountId);
  }, [accountId, load]);

  const refresh = useCallback(async () => {
    const userId = currentAccount.current;
    return userId ? load(userId) : null;
  }, [load]);

  const value = useMemo<AccountXpState>(() => {
    if (!accountId || state.userId !== accountId) return { ...OFF, status: accountId ? 'loading' : 'off', refresh };
    return { status: state.status, totalXp: state.progress?.xp ?? null, progress: state.progress, history: state.history, refresh };
  }, [accountId, state, refresh]);
  return <AccountXpContext.Provider value={value}>{children}</AccountXpContext.Provider>;
}

export function useAccountXp(): AccountXpState {
  return useContext(AccountXpContext) ?? OFF;
}

/**
 * The progress the pages show: the server progress of the signed-in regular account,
 * otherwise an empty profile. Local progress from earlier versions is never used.
 */
export function useProgressProfile(): { profile: Profile; source: 'account' | 'none'; status: AccountXpState['status'] } {
  const { store } = useStore();
  const { progress, history, status } = useAccountXp();
  const name = store.profile.name;
  const profile = useMemo(
    () => (progress ? profileFromAccount(progress, history, name) : emptyProfile(name)),
    [progress, history, name],
  );
  return { profile, source: progress ? 'account' : 'none', status };
}
