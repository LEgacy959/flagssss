import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { COUNTRY_BY_ISO } from '../data/countries';
import { GameConfig, modeKey, modeLabel } from '../lib/game';
import { checkAchievements, levelInfo, unlockedTitles, xpForRun, Achievement } from '../lib/progress';
import { loadStore, resetStore, RunRecord, saveStore, Settings, Store, todayKey } from '../lib/storage';

export interface AnswerLog {
  iso: string;
  correct: boolean;
  time: number;
  guess: string | null;
  guessType: 'text' | 'choice' | 'skip';
  hintsUsed: number;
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
  updateSettings: (s: Partial<Settings>) => void;
  setName: (n: string) => void;
  recordRun: (r: RunInput) => RunResult;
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

      setStore((s) => ({ ...s, profile: p }));
      return { record, xp, leveledUp: after > before, level: after, newAchievements, newBest };
    },
    [store.profile],
  );

  const reset = useCallback(() => setStore(resetStore()), []);

  const value = useMemo(
    () => ({ store, settings: store.settings, updateSettings, setName, recordRun, reset }),
    [store, updateSettings, setName, recordRun, reset],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const c = useContext(StoreContext);
  if (!c) throw new Error('StoreProvider fehlt');
  return c;
}
