import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { loadStore, resetStore, saveStore, Settings, Store } from '../lib/storage';

/** One answer of the current round, kept in memory for the result screen only. */
export interface AnswerLog {
  iso: string;
  correct: boolean;
  time: number;
}

interface Ctx {
  store: Store;
  settings: Settings;
  updateSettings: (s: Partial<Settings>) => void;
  setName: (n: string) => void;
  reset: () => void;
}

const StoreContext = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<Store>(() => loadStore());

  useEffect(() => saveStore(store), [store]);

  useEffect(() => {
    document.documentElement.classList.toggle('no-anim', !store.settings.animations);
  }, [store.settings.animations]);

  const updateSettings = useCallback((s: Partial<Settings>) => setStore((p) => ({ ...p, settings: { ...p.settings, ...s } })), []);
  const setName = useCallback(
    (name: string) => setStore((p) => ({ ...p, profile: { ...p.profile, name: name.trim().slice(0, 20) || 'Spieler' } })),
    [],
  );

  const reset = useCallback(() => setStore(resetStore()), []);

  const value = useMemo(
    () => ({ store, settings: store.settings, updateSettings, setName, reset }),
    [store, updateSettings, setName, reset],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const c = useContext(StoreContext);
  if (!c) throw new Error('StoreProvider fehlt');
  return c;
}
