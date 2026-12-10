import { Continent } from '../data/countries';

export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';
export type Lang = 'de' | 'en';

export interface RunRecord {
  id: string;
  date: string; // ISO
  mode: string;
  modeLabel: string;
  continent?: Continent;
  difficulty: Difficulty;
  score: number;
  correct: number;
  wrong: number;
  bestCombo: number;
  avgTime: number;
  player: string;
  daily?: string;
}

export interface CountryStat {
  seen: number;
  correct: number;
  wrong: number;
  lastWrong?: number;
  lastResult?: 'c' | 'w';
}

export interface Settings {
  sound: boolean;
  animations: boolean;
  lang: Lang;
  difficulty: Difficulty;
  includeTerritories: boolean;
}

export interface Profile {
  name: string;
  xp: number;
  title: string;
  totals: { questions: number; correct: number; wrong: number; bestStreak: number; bestScore: number; timeSum: number; timeCount: number };
  perContinent: Record<Continent, { correct: number; wrong: number }>;
  perCountry: Record<string, CountryStat>;
  bests: Record<string, number>;
  history: RunRecord[];
  achievements: string[];
  dayStreak: number;
  lastPlayedDay: string;
  mistakes: string[];
}

export interface Store {
  version: 1;
  profile: Profile;
  settings: Settings;
}

const KEY = 'flagora:v1';

export const todayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function defaultStore(): Store {
  const zero = () => ({ correct: 0, wrong: 0 });
  return {
    version: 1,
    settings: { sound: true, animations: true, lang: 'de', difficulty: 'medium', includeTerritories: false },
    profile: {
      name: 'Spieler',
      xp: 0,
      title: 'Neuling',
      totals: { questions: 0, correct: 0, wrong: 0, bestStreak: 0, bestScore: 0, timeSum: 0, timeCount: 0 },
      perContinent: { EU: zero(), AS: zero(), AF: zero(), NA: zero(), SA: zero(), OC: zero() },
      perCountry: {},
      bests: {},
      history: [],
      achievements: [],
      dayStreak: 0,
      lastPlayedDay: '',
      mistakes: [],
    },
  };
}

export function loadStore(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultStore();
    const parsed = JSON.parse(raw) as Partial<Store>;
    const d = defaultStore();
    return {
      version: 1,
      settings: { ...d.settings, ...parsed.settings },
      profile: {
        ...d.profile,
        ...parsed.profile,
        totals: { ...d.profile.totals, ...parsed.profile?.totals },
        perContinent: { ...d.profile.perContinent, ...parsed.profile?.perContinent },
      },
    };
  } catch {
    return defaultStore();
  }
}

export function saveStore(s: Store) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* Speicher voll oder gesperrt – Spiel läuft weiter */
  }
}

export function resetStore(): Store {
  localStorage.removeItem(KEY);
  return defaultStore();
}
