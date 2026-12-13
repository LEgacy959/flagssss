import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { features } from '../lib/features';
import { supabaseConfigured } from '../lib/supabase';
import { fetchAccountXp } from '../services/accountXpService';

export interface AccountXpState {
  /** off: guest, anonymous account, no backend or pilot disabled. No XP and no level exist then. */
  status: 'off' | 'loading' | 'ready' | 'error';
  totalXp: number | null;
  /** Reloads the account total from the server; resolves to null when unavailable. */
  refresh: () => Promise<number | null>;
}

const OFF: AccountXpState = { status: 'off', totalXp: null, refresh: async () => null };
const AccountXpContext = createContext<AccountXpState | null>(null);

export function AccountXpProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const accountId = features.accountXp && supabaseConfigured && !loading && user && !user.is_anonymous ? user.id : null;
  const [state, setState] = useState<{ userId: string | null; status: AccountXpState['status']; totalXp: number | null }>({
    userId: null, status: 'off', totalXp: null,
  });
  const latestRequest = useRef(0);
  const currentAccount = useRef(accountId);
  currentAccount.current = accountId;

  const load = useCallback(async (userId: string): Promise<number | null> => {
    const request = ++latestRequest.current;
    setState((previous) => ({ userId, status: 'loading', totalXp: previous.userId === userId ? previous.totalXp : null }));
    try {
      const total = await fetchAccountXp(userId);
      if (request !== latestRequest.current || currentAccount.current !== userId) return null;
      setState({ userId, status: 'ready', totalXp: total });
      return total;
    } catch {
      if (request !== latestRequest.current || currentAccount.current !== userId) return null;
      setState({ userId, status: 'error', totalXp: null });
      return null;
    }
  }, []);

  useEffect(() => {
    if (!accountId) {
      latestRequest.current += 1;
      setState({ userId: null, status: 'off', totalXp: null });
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
    return { status: state.status, totalXp: state.totalXp, refresh };
  }, [accountId, state, refresh]);
  return <AccountXpContext.Provider value={value}>{children}</AccountXpContext.Provider>;
}

export function useAccountXp(): AccountXpState {
  return useContext(AccountXpContext) ?? OFF;
}
