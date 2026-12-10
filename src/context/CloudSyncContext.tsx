import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { authErrorMessage } from '../lib/authErrors';
import { createLegacySnapshot } from '../lib/legacySnapshot';
import { importLegacySnapshot } from '../services/legacyImportService';
import { useStore } from '../store/StoreContext';

export interface CloudSyncState {
  status: 'idle' | 'syncing' | 'synced' | 'failed';
  message: string | null;
  historyCount: number;
  retry: () => Promise<void>;
}

const CloudSyncContext = createContext<CloudSyncState | null>(null);

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { store } = useStore();
  const profileRef = useRef(store.profile);
  const [status, setStatus] = useState<CloudSyncState['status']>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [historyCount, setHistoryCount] = useState(0);
  const userId = user?.id;
  profileRef.current = store.profile;

  const retry = useCallback(async () => {
    if (!userId) {
      setStatus('idle');
      setMessage(null);
      return;
    }
    setStatus('syncing');
    setMessage(null);
    try {
      const snapshot = createLegacySnapshot(profileRef.current);
      if (snapshot.history.length === 0 && snapshot.totals.questions === 0) {
        setStatus('synced');
        setHistoryCount(0);
        setMessage('Keine lokalen Altdaten zum Importieren gefunden.');
        return;
      }
      const result = await importLegacySnapshot(snapshot);
      setStatus('synced');
      setHistoryCount(result.historyCount);
      setMessage(result.duplicate ? 'Deine lokalen Statistiken sind bereits sicher importiert.' : 'Lokale Statistiken wurden privat importiert; sie fließen nicht in öffentliche Ranglisten ein.');
    } catch (error) {
      setStatus('failed');
      setMessage(authErrorMessage(error));
    }
  }, [userId]);

  useEffect(() => {
    if (userId) void retry();
    else {
      setStatus('idle');
      setMessage(null);
      setHistoryCount(0);
    }
  }, [retry, userId]);

  return <CloudSyncContext.Provider value={{ status, message, historyCount, retry }}>{children}</CloudSyncContext.Provider>;
}

export function useCloudSync() {
  const value = useContext(CloudSyncContext);
  if (!value) throw new Error('CloudSyncProvider fehlt');
  return value;
}
