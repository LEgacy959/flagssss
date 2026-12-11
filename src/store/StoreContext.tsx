import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { COUNTRY_BY_ISO } from '../data/countries';
import { useAuth } from '../context/AuthContext';
import { authErrorMessage } from '../lib/authErrors';
import { GameConfig, modeKey, modeLabel } from '../lib/game';
import { checkAchievements, levelInfo, unlockedTitles, xpForRun, Achievement } from '../lib/progress';
import {
  defaultStore,
  loadAccountStoreCache,
  loadStore,
  resetStore,
  RunRecord,
  saveAccountStoreCache,
  saveStore,
  Settings,
  Store,
  todayKey,
} from '../lib/storage';
import { AccountProgressConflictError, loadMyAccountProgress, saveMyAccountProgress } from '../services/accountProgressService';

export interface AnswerLog {
  iso: string;
  correct: boolean;
  time: number;
}

export interface RunInput {
  config: GameConfig;
  score: number;
  answers: AnswerLog[];
  bestCombo: number;
}

export interface RunResult {
  record: RunRecord;
  xp: number;
  leveledUp: boolean;
  level: number;
  newAchievements: Achievement[];
  newBest: boolean;
}

interface Ctx {
  store: Store;
  settings: Settings;
  loading: boolean;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'failed' | 'conflict';
  syncMessage: string | null;
  retrySync: () => void;
  updateSettings: (s: Partial<Settings>) => void;
  setName: (n: string) => void;
  recordRun: (r: RunInput) => RunResult;
  reset: () => void;
}

interface StoreSnapshot {
  owner: string | null;
  store: Store;
  revision: number;
  loading: boolean;
  dirty: boolean;
  syncStatus: Ctx['syncStatus'];
  syncMessage: string | null;
  errorPhase: 'load' | 'save' | 'conflict' | null;
}

const StoreContext = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const [snapshot, setSnapshot] = useState<StoreSnapshot>(() => ({
    owner: null,
    store: defaultStore(),
    revision: 0,
    loading: true,
    dirty: false,
    syncStatus: 'idle',
    syncMessage: null,
    errorPhase: null,
  }));
  const [loadRetry, setLoadRetry] = useState(0);
  const loadGeneration = useRef(0);
  const activeUserId = useRef<string | null>(null);
  const revisions = useRef(new Map<string, number>());
  const saveQueues = useRef(new Map<string, Promise<void>>());
  activeUserId.current = authLoading ? null : userId;

  const ownsSnapshot = !authLoading && snapshot.owner === userId;
  const loading = authLoading || !ownsSnapshot || snapshot.loading;
  const store = loading ? defaultStore() : snapshot.store;

  useEffect(() => {
    if (authLoading) return;

    let active = true;
    const generation = ++loadGeneration.current;
    const owner = userId;
    if (owner === null) {
      setSnapshot({
        owner: null,
        store: loadStore(),
        revision: 0,
        loading: false,
        dirty: false,
        syncStatus: 'idle',
        syncMessage: null,
        errorPhase: null,
      });
      return () => {
        active = false;
      };
    }

    const cached = loadAccountStoreCache(owner);
    setSnapshot({
      owner,
      store: defaultStore(),
      revision: 0,
      loading: true,
      dirty: false,
      syncStatus: 'syncing',
      syncMessage: null,
      errorPhase: null,
    });

    void loadMyAccountProgress(owner).then((remote) => {
      if (!active || generation !== loadGeneration.current || activeUserId.current !== owner) return;
      revisions.current.set(owner, remote.revision);
      if (cached?.pending) {
        if (cached.revision === remote.revision) {
          setSnapshot({
            owner,
            store: cached.store,
            revision: remote.revision,
            loading: false,
            dirty: true,
            syncStatus: 'syncing',
            syncMessage: null,
            errorPhase: null,
          });
        } else {
          setSnapshot({
            owner,
            store: cached.store,
            revision: cached.revision,
            loading: false,
            dirty: false,
            syncStatus: 'conflict',
            syncMessage: 'Ein anderer Gerätestand wurde gespeichert. Deine lokale Fassung bleibt auf diesem Gerät erhalten und wurde nicht überschrieben.',
            errorPhase: 'conflict',
          });
        }
        return;
      }

      saveAccountStoreCache(owner, remote.store, remote.revision, false);
      setSnapshot({
        owner,
        store: remote.store,
        revision: remote.revision,
        loading: false,
        dirty: false,
        syncStatus: 'synced',
        syncMessage: null,
        errorPhase: null,
      });
    }).catch((error: unknown) => {
      if (!active || generation !== loadGeneration.current || activeUserId.current !== owner) return;
      setSnapshot({
        owner,
        store: cached?.store ?? defaultStore(),
        revision: cached?.revision ?? 0,
        loading: false,
        dirty: false,
        syncStatus: 'failed',
        syncMessage: authErrorMessage(error),
        errorPhase: 'load',
      });
    });

    return () => {
      active = false;
    };
  }, [authLoading, userId, loadRetry]);

  useEffect(() => {
    if (authLoading || loading || !snapshot.dirty || snapshot.owner !== userId) return;
    const owner = userId;
    const storeToSave = snapshot.store;
    const baseRevision = snapshot.revision;

    if (owner === null) {
      saveStore(storeToSave);
      setSnapshot((previous) => previous.owner === null && previous.store === storeToSave
        ? { ...previous, dirty: false, syncMessage: null }
        : previous);
      return;
    }
    if (snapshot.errorPhase === 'conflict') return;

    saveAccountStoreCache(owner, storeToSave, baseRevision, true);
    setSnapshot((previous) => previous.owner === owner
      ? { ...previous, syncStatus: 'syncing', syncMessage: null, errorPhase: null }
      : previous);

    const previousQueue = saveQueues.current.get(owner) ?? Promise.resolve();
    const queuedSave = previousQueue.catch(() => undefined).then(async () => {
      if (activeUserId.current !== owner) return;
      const expectedRevision = revisions.current.get(owner) ?? baseRevision;
      const nextRevision = await saveMyAccountProgress(owner, storeToSave, expectedRevision);
      revisions.current.set(owner, nextRevision);
      saveAccountStoreCache(owner, storeToSave, nextRevision, false);
      setSnapshot((previous) => {
        if (previous.owner !== owner) return previous;
        if (previous.store !== storeToSave) {
          return { ...previous, revision: nextRevision, syncStatus: 'syncing', syncMessage: null };
        }
        return {
          ...previous,
          revision: nextRevision,
          dirty: false,
          syncStatus: 'synced',
          syncMessage: null,
          errorPhase: null,
        };
      });
    }).catch((error: unknown) => {
      const conflict = error instanceof AccountProgressConflictError;
      saveAccountStoreCache(owner, storeToSave, baseRevision, true);
      setSnapshot((previous) => previous.owner === owner && activeUserId.current === owner
        ? {
            ...previous,
            dirty: false,
            syncStatus: conflict ? 'conflict' : 'failed',
            syncMessage: authErrorMessage(error),
            errorPhase: conflict ? 'conflict' : 'save',
          }
        : previous);
    });
    saveQueues.current.set(owner, queuedSave);
  }, [authLoading, loading, snapshot.dirty, snapshot.errorPhase, snapshot.owner, snapshot.revision, snapshot.store, userId]);

  useEffect(() => {
    document.documentElement.classList.toggle('no-anim', !store.settings.animations);
  }, [store.settings.animations]);

  const updateStore = useCallback((update: (current: Store) => Store) => {
    setSnapshot((previous) => {
      if (previous.owner !== userId || previous.loading || authLoading) return previous;
      return {
        ...previous,
        store: update(previous.store),
        dirty: true,
        syncStatus: userId ? 'syncing' : 'idle',
        syncMessage: null,
        errorPhase: null,
      };
    });
  }, [authLoading, userId]);

  const updateSettings = useCallback((settings: Partial<Settings>) => {
    updateStore((current) => ({ ...current, settings: { ...current.settings, ...settings } }));
  }, [updateStore]);
  const setName = useCallback(
    (name: string) => updateStore((current) => ({
      ...current,
      profile: { ...current.profile, name: name.trim().slice(0, 20) || 'Spieler' },
    })),
    [updateStore],
  );

  const recordRun = useCallback(
    (input: RunInput): RunResult => {
      const p = structuredClone(store.profile);
      const { config } = input;
      const answers = input.answers.filter((answer) => COUNTRY_BY_ISO[answer.iso] && Number.isFinite(answer.time) && answer.time >= 0);
      const correct = answers.filter((a) => a.correct).length;
      const wrong = answers.length - correct;
      const avgTime = answers.length ? answers.reduce((s, a) => s + a.time, 0) / answers.length : 0;

      answers.forEach((a) => {
        const c = COUNTRY_BY_ISO[a.iso];
        const st = (p.perCountry[a.iso] ??= { seen: 0, correct: 0, wrong: 0 });
        st.seen++;
        if (a.correct) {
          st.correct++;
          st.lastResult = 'c';
          p.mistakes = p.mistakes.filter((i) => i !== a.iso);
        } else {
          st.wrong++;
          st.lastResult = 'w';
          st.lastWrong = Date.now();
          if (!p.mistakes.includes(a.iso)) p.mistakes.push(a.iso);
        }
        const pc = p.perContinent[c.continent];
        if (a.correct) pc.correct++;
        else pc.wrong++;
        p.totals.timeSum += a.time;
        p.totals.timeCount++;
      });
      p.mistakes = p.mistakes.slice(-100);
      p.totals.questions += answers.length;
      p.totals.correct += correct;
      p.totals.wrong += wrong;
      p.totals.bestStreak = Math.max(p.totals.bestStreak, input.bestCombo);
      p.totals.bestScore = Math.max(p.totals.bestScore, input.score);

      const modeStats = (p.perMode[config.mode] ??= { runs: 0, questions: 0, correct: 0, wrong: 0, bestScore: 0 });
      modeStats.runs += 1;
      modeStats.questions += answers.length;
      modeStats.correct += correct;
      modeStats.wrong += wrong;
      modeStats.bestScore = Math.max(modeStats.bestScore, input.score);

      const key = modeKey(config);
      const newBest = input.score > (p.bests[key] ?? 0);
      if (newBest) p.bests[key] = input.score;

      const today = todayKey();
      if (p.lastPlayedDay !== today) {
        const y = new Date();
        y.setDate(y.getDate() - 1);
        p.dayStreak = p.lastPlayedDay === todayKey(y) ? p.dayStreak + 1 : 1;
        p.lastPlayedDay = today;
      }

      const record: RunRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        date: new Date().toISOString(),
        mode: config.mode,
        modeLabel: modeLabel(config),
        continent: config.continent,
        difficulty: config.difficulty,
        score: input.score,
        correct,
        wrong,
        bestCombo: input.bestCombo,
        avgTime,
        player: p.name,
        daily: config.daily,
      };
      p.history = [record, ...p.history].slice(0, 300);

      const xp = xpForRun({ correct, difficulty: config.difficulty, bestCombo: input.bestCombo, daily: config.daily });
      const before = levelInfo(p.xp).level;
      p.xp += xp;
      const after = levelInfo(p.xp).level;
      p.title = unlockedTitles(after).slice(-1)[0].name;

      const newAchievements = checkAchievements(p, record);
      p.achievements = [...p.achievements, ...newAchievements.map((a) => a.id)];

      updateStore((current) => ({ ...current, profile: p }));
      return { record, xp, leveledUp: after > before, level: after, newAchievements, newBest };
    },
    [store, updateStore],
  );

  const reset = useCallback(() => {
    if (userId) return;
    setSnapshot({
      owner: null,
      store: resetStore(),
      revision: 0,
      loading: false,
      dirty: false,
      syncStatus: 'idle',
      syncMessage: null,
      errorPhase: null,
    });
  }, [userId]);

  const retrySync = useCallback(() => {
    if (!userId || snapshot.owner !== userId) return;
    if (snapshot.errorPhase === 'load') {
      setLoadRetry((value) => value + 1);
    } else if (snapshot.errorPhase === 'save') {
      setSnapshot((previous) => previous.owner === userId
        ? { ...previous, dirty: true, syncStatus: 'syncing', syncMessage: null, errorPhase: null }
        : previous);
    }
  }, [snapshot.errorPhase, snapshot.owner, userId]);

  const value = useMemo(
    () => ({
      store,
      settings: store.settings,
      loading,
      syncStatus: ownsSnapshot ? snapshot.syncStatus : 'syncing',
      syncMessage: ownsSnapshot ? snapshot.syncMessage : null,
      retrySync,
      updateSettings,
      setName,
      recordRun,
      reset,
    }),
    [store, loading, ownsSnapshot, snapshot.syncStatus, snapshot.syncMessage, retrySync, updateSettings, setName, recordRun, reset],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const c = useContext(StoreContext);
  if (!c) throw new Error('StoreProvider fehlt');
  return c;
}
