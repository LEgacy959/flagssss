import { Continent, COUNTRY_BY_ISO } from '../data/countries';
import { GameConfig, ModeId, modeLabel } from './game';
import { unlockedTitles } from './progress';
import { defaultStore, Difficulty, Profile, RunRecord } from './storage';

/** Server-side account progress (get_my_account_progress). All values are computed by the server. */
export interface AccountProgress {
  xp: number;
  level: number;
  levelXp: number;
  levelNeed: number;
  /** XP earned today (UTC) and the server-side limits per UTC day and per run. */
  xpToday: number;
  xpDayLimit: number;
  xpRunLimit: number;
  games: number;
  correct: number;
  answers: number;
  answerMs: number;
  bestScore: number;
  bestCombo: number;
  perfectRuns: number;
  dailyRuns: number;
  dayStreak: number;
  bestDayStreak: number;
  lastPlayDate: string | null;
  dailyDoneToday: boolean;
  today: string;
  countries: { iso: string; continent: Continent; seen: number; correct: number; lastCorrect: boolean }[];
  modes: { key: string; mode: ModeId; difficulty: Difficulty; runs: number; questions: number; correct: number; bestScore: number; bestCorrect: number; bestCombo: number }[];
  achievements: { id: string; runId: string; unlockedAt: string }[];
}

/** One counted run of the account (get_my_run_history). */
export interface AccountRun {
  runId: string;
  mode: ModeId;
  continent: Continent | null;
  difficulty: Difficulty;
  score: number;
  correct: number;
  totalQuestions: number;
  bestCombo: number;
  durationMs: number;
  avgAnswerMs: number;
  dailyDate: string | null;
  submittedAt: string;
  xp: number;
}

const MODES: readonly ModeId[] = ['world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'];
const DIFFS: readonly Difficulty[] = ['easy', 'medium', 'hard', 'expert'];
const CONTINENTS: readonly Continent[] = ['EU', 'AS', 'AF', 'NA', 'SA', 'OC'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const invalid = (): never => {
  throw new Error('Der Server hat ungültigen Fortschritt zurückgegeben.');
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
function int(value: unknown): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) invalid();
  return n as number;
}
function text(value: unknown, pattern?: RegExp): string {
  if (typeof value !== 'string' || value.length > 64 || (pattern && !pattern.test(value))) invalid();
  return value as string;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) invalid();
  return value as T;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid();
  return value as unknown[];
}
const dayOrNull = (value: unknown) => (value === null || value === undefined ? null : text(value, DAY));

export function parseAccountProgress(value: unknown): AccountProgress {
  if (!isRecord(value)) invalid();
  const v = value as Record<string, unknown>;
  const progress: AccountProgress = {
    xp: int(v.xp),
    level: int(v.level),
    levelXp: int(v.levelXp),
    levelNeed: int(v.levelNeed),
    xpToday: int(v.xpToday),
    xpDayLimit: int(v.xpDayLimit),
    xpRunLimit: int(v.xpRunLimit),
    games: int(v.games),
    correct: int(v.correct),
    answers: int(v.answers),
    answerMs: int(v.answerMs),
    bestScore: int(v.bestScore),
    bestCombo: int(v.bestCombo),
    perfectRuns: int(v.perfectRuns),
    dailyRuns: int(v.dailyRuns),
    dayStreak: int(v.dayStreak),
    bestDayStreak: int(v.bestDayStreak),
    lastPlayDate: dayOrNull(v.lastPlayDate),
    dailyDoneToday: v.dailyDoneToday === true,
    today: text(v.today, DAY),
    countries: list(v.countries, 1000).map((item) => {
      if (!isRecord(item)) invalid();
      const c = item as Record<string, unknown>;
      const seen = int(c.seen);
      const correct = int(c.correct);
      if (correct > seen || typeof c.lastCorrect !== 'boolean') invalid();
      return { iso: text(c.iso, /^[a-z]{2}(-[a-z]{2,3})?$/), continent: oneOf(c.continent, CONTINENTS), seen, correct, lastCorrect: c.lastCorrect as boolean };
    }),
    modes: list(v.modes, 500).map((item) => {
      if (!isRecord(item)) invalid();
      const m = item as Record<string, unknown>;
      return {
        key: text(m.key),
        mode: oneOf(m.mode, MODES),
        difficulty: oneOf(m.difficulty, DIFFS),
        runs: int(m.runs),
        questions: int(m.questions),
        correct: int(m.correct),
        bestScore: int(m.bestScore),
        bestCorrect: int(m.bestCorrect),
        bestCombo: int(m.bestCombo),
      };
    }),
    achievements: list(v.achievements, 100).map((item) => {
      if (!isRecord(item)) invalid();
      const a = item as Record<string, unknown>;
      return { id: text(a.id), runId: text(a.runId), unlockedAt: text(a.unlockedAt) };
    }),
  };
  if (progress.level < 1 || progress.levelXp >= progress.levelNeed || progress.correct > progress.answers) invalid();
  return progress;
}

export function parseRunHistory(value: unknown): AccountRun[] {
  return list(value, 50).map((item) => {
    if (!isRecord(item)) invalid();
    const r = item as Record<string, unknown>;
    const run: AccountRun = {
      runId: text(r.run_id),
      mode: oneOf(r.mode, MODES),
      continent: r.continent === null || r.continent === undefined ? null : oneOf(r.continent, CONTINENTS),
      difficulty: oneOf(r.difficulty, DIFFS),
      score: int(r.score),
      correct: int(r.correct),
      totalQuestions: int(r.total_questions),
      bestCombo: int(r.best_combo),
      durationMs: int(r.duration_ms),
      avgAnswerMs: int(r.avg_answer_ms),
      dailyDate: dayOrNull(r.daily_date),
      submittedAt: text(r.submitted_at),
      xp: int(r.xp),
    };
    if (run.correct > run.totalQuestions) invalid();
    return run;
  });
}

function runLabel(run: AccountRun): string {
  if (run.mode === 'time') return 'Time Attack';
  const config: GameConfig = { mode: run.mode, difficulty: run.difficulty, includeTerritories: false, ...(run.continent ? { continent: run.continent } : {}) };
  return modeLabel(config);
}

/** Empty progress: guests, anonymous accounts and accounts whose progress is not loaded. */
export function emptyProfile(name: string): Profile {
  return { ...defaultStore().profile, name };
}

/**
 * Builds the profile shape the pages render from the server progress of an account.
 * Nothing here comes from local storage except the display name.
 */
export function profileFromAccount(progress: AccountProgress, history: AccountRun[], name: string): Profile {
  const profile = emptyProfile(name);
  profile.xp = progress.xp;
  profile.title = unlockedTitles(progress.level).slice(-1)[0].name;
  profile.totals = {
    questions: progress.answers,
    correct: progress.correct,
    wrong: progress.answers - progress.correct,
    bestStreak: progress.bestCombo,
    bestScore: progress.bestScore,
    timeSum: progress.answerMs / 1000,
    timeCount: progress.answers,
  };
  for (const c of progress.countries) {
    if (!COUNTRY_BY_ISO[c.iso]) continue;
    profile.perCountry[c.iso] = { seen: c.seen, correct: c.correct, wrong: c.seen - c.correct, lastResult: c.lastCorrect ? 'c' : 'w' };
    profile.perContinent[c.continent].correct += c.correct;
    profile.perContinent[c.continent].wrong += c.seen - c.correct;
    if (!c.lastCorrect) profile.mistakes.push(c.iso);
  }
  for (const m of progress.modes) {
    const stats = (profile.perMode[m.mode] ??= { runs: 0, questions: 0, correct: 0, wrong: 0, bestScore: 0 });
    stats.runs += m.runs;
    stats.questions += m.questions;
    stats.correct += m.correct;
    stats.wrong += m.questions - m.correct;
    stats.bestScore = Math.max(stats.bestScore, m.bestScore);
    profile.bests[m.key] = m.bestScore;
  }
  profile.history = history.map((run): RunRecord => ({
    id: run.runId,
    date: run.submittedAt,
    mode: run.mode,
    modeLabel: runLabel(run),
    ...(run.continent ? { continent: run.continent } : {}),
    difficulty: run.difficulty,
    score: run.score,
    correct: run.correct,
    wrong: run.totalQuestions - run.correct,
    bestCombo: run.bestCombo,
    avgTime: run.avgAnswerMs / 1000,
    player: name,
    ...(run.dailyDate ? { daily: run.dailyDate } : {}),
  }));
  profile.achievements = progress.achievements.map((a) => a.id);
  profile.dayStreak = progress.dayStreak;
  profile.lastPlayedDay = progress.lastPlayDate ?? '';
  return profile;
}
