import { Continent, COUNTRIES, CONTINENTS, Country, COUNTRY_BY_ISO, SIMILAR_ISO, similarTo } from '../data/countries.ts';
import type { Difficulty } from './storage.ts';

export type ModeId =
  | 'world'
  | 'continent'
  | 'endless'
  | 'time'
  | 'survival'
  | 'choice'
  | 'hardcore'
  | 'daily';

export interface GameConfig {
  mode: ModeId;
  difficulty: Difficulty;
  continent?: Continent;
  duration?: 60 | 120;
  includeTerritories: boolean;
  /** Optionale feste Fragenliste für Trainingsrunden. */
  fixedIsos?: string[];
  daily?: string;
}

export interface ModeInfo {
  id: ModeId;
  title: string;
  desc: string;
  icon: string;
}

export const MODES: ModeInfo[] = [
  { id: 'world', title: 'World Challenge', desc: '20 Flaggen aus der ganzen Welt.', icon: 'Globe' },
  { id: 'continent', title: 'Kontinente', desc: 'Wähle einen Kontinent und meistere ihn.', icon: 'Map' },
  { id: 'endless', title: 'Endless', desc: 'Unendlich viele Flaggen – ein Fehler beendet die Runde.', icon: 'Infinity' },
  { id: 'time', title: 'Time Attack', desc: '60 oder 120 Sekunden. So viele wie möglich.', icon: 'Timer' },
  { id: 'survival', title: 'Survival', desc: '3 Leben. Mit jedem Level wird es härter.', icon: 'Heart' },
  { id: 'choice', title: 'Multiple Choice', desc: 'Vier Antworten, eine ist richtig.', icon: 'ListChecks' },
  { id: 'hardcore', title: 'Hardcore', desc: 'Keine Hilfen, nur 2 Fehlversuche, exakte Namen.', icon: 'Skull' },
  { id: 'daily', title: 'Daily Challenge', desc: 'Jeden Tag 10 neue Flaggen – für alle gleich.', icon: 'CalendarDays' },
];

export const DIFFICULTIES: { id: Difficulty; label: string; desc: string; mult: number }[] = [
  { id: 'easy', label: 'Einfach', desc: 'Bekannte Länder, Multiple Choice, Hinweise', mult: 1 },
  { id: 'medium', label: 'Mittel', desc: 'Bekannte und mittlere Länder, 1 Hinweis', mult: 1.5 },
  { id: 'hard', label: 'Schwer', desc: 'Alle Länder, keine Hilfen', mult: 2 },
  { id: 'expert', label: 'Experte', desc: 'Ähnliche Flaggen, exakte Namen', mult: 3 },
];

export const modeLabel = (c: GameConfig): string => {
  if (c.mode === 'continent') return `Kontinent: ${CONTINENTS.find((x) => x.id === c.continent)?.de ?? ''}`;
  if (c.mode === 'time') return `Time Attack ${c.duration}s`;
  if (c.mode === 'daily') return 'Daily Challenge';
  if (c.fixedIsos && c.mode === 'world') return 'Training';
  return MODES.find((m) => m.id === c.mode)!.title;
};

export const modeKey = (c: GameConfig): string =>
  [c.mode, c.continent ?? '', c.duration ?? '', c.mode === 'daily' ? '' : c.difficulty].join(':');

/* ---------- Regeln pro Konfiguration ---------- */

export interface Rules {
  choices: boolean;
  hints: number;
  lives: number;
  maxQuestions: number | null;
  timeLimit: number | null;
  exact: boolean;
  perQuestionTime: number | null;
  levels: boolean;
}

export function isTimeExpired(timeLimit: number | null, endAt: number, now: number): boolean {
  return timeLimit !== null && now >= endAt;
}

export function shouldFinishRound(input: {
  nextIndex: number;
  total: number | null;
  lives: number;
  timeLimit: number | null;
  endAt: number;
  now: number;
}): boolean {
  return input.lives <= 0 || isTimeExpired(input.timeLimit, input.endAt, input.now) || (input.total !== null && input.nextIndex >= input.total);
}

export function canSubmitAnswer(state: { phase: 'ask' | 'feedback' | 'done'; locked: boolean; finished: boolean }): boolean {
  return state.phase === 'ask' && !state.locked && !state.finished;
}

export function canAdvanceQuestion(state: { phase: 'ask' | 'feedback' | 'done'; finished: boolean }): boolean {
  return state.phase === 'feedback' && !state.finished;
}

export function rulesFor(c: GameConfig): Rules {
  const d = c.difficulty;
  const r: Rules = {
    choices: d === 'easy',
    hints: d === 'easy' ? 3 : d === 'medium' ? 1 : 0,
    lives: Infinity,
    maxQuestions: null,
    timeLimit: null,
    exact: d === 'expert',
    perQuestionTime: null,
    levels: false,
  };
  if (d === 'expert') r.choices = false;
  switch (c.mode) {
    case 'world':
    case 'continent':
      r.maxQuestions = c.fixedIsos ? c.fixedIsos.length : 20;
      break;
    case 'endless':
      r.lives = 1;
      break;
    case 'time':
      r.timeLimit = c.duration ?? 60;
      break;
    case 'survival':
      r.lives = 3;
      r.levels = true;
      break;
    case 'choice':
      r.choices = true;
      r.maxQuestions = 20;
      r.hints = 0;
      r.exact = false;
      break;
    case 'hardcore':
      r.choices = false;
      r.hints = 0;
      r.lives = 2;
      r.exact = true;
      break;
    case 'daily':
      r.maxQuestions = 10;
      r.choices = false;
      r.hints = 1;
      break;
  }
  return r;
}

/* ---------- Zufall ---------- */

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const seedFromString = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

export function shuffle<T>(arr: T[], rnd: () => number = Math.random): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- Pool ---------- */

export function poolFor(c: GameConfig, level = 1): Country[] {
  let pool = COUNTRIES.filter((x) => c.includeTerritories || !x.territory);
  if (c.continent) pool = pool.filter((x) => x.continent === c.continent);
  if (c.mode === 'daily') return COUNTRIES.filter((x) => !x.territory);
  if (c.mode === 'survival') {
    const maxTier = level <= 2 ? 1 : level <= 4 ? 2 : 3;
    const filtered = pool.filter((x) => x.tier <= maxTier);
    if (filtered.length >= 8) pool = filtered;
    if (level >= 7) {
      const similar = pool.filter((x) => SIMILAR_ISO.has(x.iso));
      if (similar.length >= 6) pool = similar;
    }
  } else {
    const d = c.difficulty;
    if (d === 'easy') pool = pool.filter((x) => x.tier === 1);
    else if (d === 'medium') pool = pool.filter((x) => x.tier <= 2);
    else if (d === 'expert') {
      const sim = pool.filter((x) => SIMILAR_ISO.has(x.iso));
      if (sim.length >= 6) pool = sim;
    }
  }
  // Fallback für kleine Pools (z. B. Ozeanien im Easy-Modus)
  if (pool.length < 8) {
    pool = COUNTRIES.filter((x) => (c.includeTerritories || !x.territory) && (!c.continent || x.continent === c.continent));
  }
  return pool;
}

export interface Question {
  country: Country;
  options?: Country[];
}

export function buildOptions(answer: Country, all: Country[], expertSimilar: boolean, rnd: () => number = Math.random): Country[] {
  const wrong: Country[] = [];
  const add = (c: Country) => {
    if (c.iso !== answer.iso && !wrong.some((w) => w.iso === c.iso) && wrong.length < 3) wrong.push(c);
  };
  const sameContinent = shuffle(all.filter((c) => c.continent === answer.continent), rnd);
  if (expertSimilar) shuffle(similarTo(answer.iso), rnd).forEach(add);
  sameContinent.forEach((c) => wrong.length < 2 && add(c));
  shuffle(all, rnd).forEach(add);
  if (wrong.length < 3) shuffle(COUNTRIES, rnd).forEach(add);
  return shuffle([answer, ...wrong], rnd);
}

/** Erzeugt die komplette Fragenliste für Modi mit fester Länge. */
export function buildFixedQuestions(c: GameConfig, rules: Rules): Question[] {
  const rnd = c.mode === 'daily' ? mulberry32(seedFromString(c.daily ?? 'daily')) : Math.random;
  let countries: Country[];
  if (c.mode === 'daily') {
    const base = COUNTRIES.filter((country) => !country.territory).sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0));
    countries = shuffle(base, rnd).slice(0, rules.maxQuestions ?? base.length);
  } else if (c.fixedIsos) {
    const eligible = new Set(
      COUNTRIES.filter((country) => (c.includeTerritories || !country.territory) && (!c.continent || country.continent === c.continent)).map((country) => country.iso),
    );
    countries = [...new Set(c.fixedIsos)].map((iso) => COUNTRY_BY_ISO[iso]).filter((country): country is Country => !!country && eligible.has(country.iso));
  } else {
    const pool = poolFor(c);
    countries = shuffle(pool, rnd).slice(0, rules.maxQuestions ?? pool.length);
  }
  const pool = poolFor({ ...c, mode: c.mode === 'daily' ? 'daily' : c.mode });
  return countries.map((country) => ({
    country,
    options: rules.choices ? buildOptions(country, pool, c.difficulty === 'expert', rnd) : undefined,
  }));
}

/** Lazy-Generator für Endless / Time Attack / Survival – keine Duplikate, bis der Pool erschöpft ist. */
export class QuestionStream {
  private used = new Set<string>();
  private lastIso = '';
  constructor(private cfg: GameConfig, private rules: Rules) {}

  next(level = 1): Question | null {
    const pool = poolFor(this.cfg, level);
    if (pool.length === 0) return null;
    let candidates = pool.filter((c) => !this.used.has(c.iso));
    if (candidates.length === 0) {
      this.used.clear();
      candidates = pool.filter((c) => c.iso !== this.lastIso);
      if (candidates.length === 0) candidates = pool;
    }
    // Survival: höhere Level bevorzugen ähnliche Flaggen
    if (this.rules.levels && level >= 7) {
      const sim = candidates.filter((c) => SIMILAR_ISO.has(c.iso));
      if (sim.length) candidates = sim;
    }
    const country = candidates[Math.floor(Math.random() * candidates.length)];
    this.used.add(country.iso);
    this.lastIso = country.iso;
    return {
      country,
      options: this.rules.choices ? buildOptions(country, pool, this.cfg.difficulty === 'expert') : undefined,
    };
  }
}

/* ---------- Punkte ---------- */

export const comboMultiplier = (combo: number) => Math.min(1 + Math.floor(combo / 3) * 0.25, 3);

export function scoreFor(opts: { difficulty: Difficulty; combo: number; seconds: number; hintsUsed: number; choices: boolean }): number {
  const diff = DIFFICULTIES.find((d) => d.id === opts.difficulty)!.mult;
  const speed = Math.max(0, 1 - opts.seconds / 15) * 50;
  const base = (100 + speed) * diff * (opts.choices ? 0.6 : 1) - opts.hintsUsed * 30;
  return Math.max(10, Math.round(base * comboMultiplier(opts.combo)));
}
