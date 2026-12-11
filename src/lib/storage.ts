import { CONTINENTS, COUNTRY_BY_ISO, Continent } from '../data/countries';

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

export interface ModeStats {
  runs: number;
  questions: number;
  correct: number;
  wrong: number;
  bestScore: number;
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
  perMode: Record<string, ModeStats>;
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
const RECOVERY_KEY = `${KEY}:recovery`;
const CONTINENT_IDS: Continent[] = ['EU', 'AS', 'AF', 'NA', 'SA', 'OC'];
const MODE_IDS = ['world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'];
const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard', 'expert'];
const MAX_PROFILE_XP = 1_000_000_000_000;
let storageWarningShown = false;

export interface AccountStoreCache {
  userId: string;
  revision: number;
  pending: boolean;
  store: Store;
}

function accountStorageKey(userId: string) {
  return `${KEY}:account:${encodeURIComponent(userId)}`;
}

export const todayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const utcDayKey = (d = new Date()) => d.toISOString().slice(0, 10);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function amount(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function dateString(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
}

export function defaultStore(): Store {
  const zero = () => ({ correct: 0, wrong: 0 });
  const emptyMode = () => ({ runs: 0, questions: 0, correct: 0, wrong: 0, bestScore: 0 });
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
      perMode: Object.fromEntries(MODE_IDS.map((id) => [id, emptyMode()])),
      bests: {},
      history: [],
      achievements: [],
      dayStreak: 0,
      lastPlayedDay: '',
      mistakes: [],
    },
  };
}

function validRun(value: unknown): value is RunRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.date === 'string' &&
    Number.isFinite(Date.parse(value.date)) &&
    typeof value.mode === 'string' &&
    MODE_IDS.includes(value.mode) &&
    typeof value.modeLabel === 'string' &&
    DIFFICULTIES.includes(value.difficulty as Difficulty) &&
    typeof value.player === 'string' &&
    typeof value.score === 'number' &&
    Number.isFinite(value.score) &&
    value.score >= 0 &&
    typeof value.correct === 'number' &&
    Number.isFinite(value.correct) &&
    value.correct >= 0 &&
    typeof value.wrong === 'number' &&
    Number.isFinite(value.wrong) &&
    value.wrong >= 0 &&
    typeof value.bestCombo === 'number' &&
    Number.isFinite(value.bestCombo) &&
    value.bestCombo >= 0 &&
    typeof value.avgTime === 'number' &&
    Number.isFinite(value.avgTime) &&
    value.avgTime >= 0 &&
    (value.continent === undefined || CONTINENTS.some((continent) => continent.id === value.continent)) &&
    (value.daily === undefined || typeof value.daily === 'string')
  );
}

export function sanitizeStore(value: unknown): Store {
  const defaults = defaultStore();
  if (!isRecord(value)) return defaults;

  const rawSettings = isRecord(value.settings) ? value.settings : {};
  const rawProfile = isRecord(value.profile) ? value.profile : {};
  const rawTotals = isRecord(rawProfile.totals) ? rawProfile.totals : {};
  const profile = defaults.profile;
  const totals = {
    questions: count(rawTotals.questions),
    correct: count(rawTotals.correct),
    wrong: count(rawTotals.wrong),
    bestStreak: count(rawTotals.bestStreak),
    bestScore: count(rawTotals.bestScore),
    timeSum: amount(rawTotals.timeSum),
    timeCount: count(rawTotals.timeCount),
  };

  const rawContinents = isRecord(rawProfile.perContinent) ? rawProfile.perContinent : {};
  const perContinent = Object.fromEntries(
    CONTINENT_IDS.map((id) => {
      const stats = isRecord(rawContinents[id]) ? rawContinents[id] : {};
      return [id, { correct: count(stats.correct), wrong: count(stats.wrong) }];
    }),
  ) as Profile['perContinent'];

  const rawCountries = isRecord(rawProfile.perCountry) ? rawProfile.perCountry : {};
  const perCountry: Profile['perCountry'] = {};
  for (const [iso, value] of Object.entries(rawCountries)) {
    if (!COUNTRY_BY_ISO[iso] || !isRecord(value)) continue;
    const correct = count(value.correct);
    const wrong = count(value.wrong);
    const stat: CountryStat = { seen: Math.max(count(value.seen), correct + wrong), correct, wrong };
    if (typeof value.lastWrong === 'number' && Number.isFinite(value.lastWrong) && value.lastWrong >= 0) stat.lastWrong = value.lastWrong;
    if (value.lastResult === 'c' || value.lastResult === 'w') stat.lastResult = value.lastResult;
    perCountry[iso] = stat;
  }

  const rawHistory = Array.isArray(rawProfile.history) ? rawProfile.history.filter(validRun).slice(0, 300) : [];
  const history = rawHistory.map((run) => ({
    ...run,
    score: amount(run.score),
    correct: count(run.correct),
    wrong: count(run.wrong),
    bestCombo: count(run.bestCombo),
    avgTime: amount(run.avgTime),
    continent: CONTINENT_IDS.includes(run.continent as Continent) ? run.continent : undefined,
    daily: dateString(run.daily) || undefined,
  }));
  const rawModes = isRecord(rawProfile.perMode) ? rawProfile.perMode : {};
  const perMode: Profile['perMode'] = { ...defaults.profile.perMode };
  for (const mode of MODE_IDS) {
    const stats = isRecord(rawModes[mode]) ? rawModes[mode] : null;
    if (stats) {
      perMode[mode] = {
        runs: count(stats.runs),
        questions: count(stats.questions),
        correct: count(stats.correct),
        wrong: count(stats.wrong),
        bestScore: amount(stats.bestScore),
      };
    } else {
      const runs = history.filter((run) => run.mode === mode);
      perMode[mode] = runs.reduce(
        (total, run) => ({
          runs: total.runs + 1,
          questions: total.questions + run.correct + run.wrong,
          correct: total.correct + run.correct,
          wrong: total.wrong + run.wrong,
          bestScore: Math.max(total.bestScore, run.score),
        }),
        { ...defaults.profile.perMode[mode] },
      );
    }
  }

  const rawBests = isRecord(rawProfile.bests) ? rawProfile.bests : {};
  const bests = Object.fromEntries(
    Object.entries(rawBests)
      .filter(([key, score]) => key.length <= 100 && typeof score === 'number' && Number.isFinite(score) && score >= 0)
      .map(([key, score]) => [key, score as number]),
  );
  const achievements = Array.isArray(rawProfile.achievements)
    ? [...new Set(rawProfile.achievements.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64))]
    : [];
  const mistakes = Array.isArray(rawProfile.mistakes)
    ? [...new Set(rawProfile.mistakes.filter((iso): iso is string => typeof iso === 'string' && !!COUNTRY_BY_ISO[iso]))].slice(-100)
    : [];

  return {
    version: 1,
    settings: {
      sound: typeof rawSettings.sound === 'boolean' ? rawSettings.sound : defaults.settings.sound,
      animations: typeof rawSettings.animations === 'boolean' ? rawSettings.animations : defaults.settings.animations,
      lang: rawSettings.lang === 'en' || rawSettings.lang === 'de' ? rawSettings.lang : defaults.settings.lang,
      difficulty: DIFFICULTIES.includes(rawSettings.difficulty as Difficulty) ? (rawSettings.difficulty as Difficulty) : defaults.settings.difficulty,
      includeTerritories: typeof rawSettings.includeTerritories === 'boolean' ? rawSettings.includeTerritories : defaults.settings.includeTerritories,
    },
    profile: {
      ...profile,
      name: typeof rawProfile.name === 'string' ? rawProfile.name.trim().slice(0, 20) || profile.name : profile.name,
      xp: Math.min(amount(rawProfile.xp), MAX_PROFILE_XP),
      title: typeof rawProfile.title === 'string' ? rawProfile.title.slice(0, 40) : profile.title,
      totals,
      perContinent,
      perCountry,
      perMode,
      bests,
      history,
      achievements,
      dayStreak: count(rawProfile.dayStreak),
      lastPlayedDay: dateString(rawProfile.lastPlayedDay),
      mistakes,
    },
  };
}

function warnStorage(message: string, error: unknown) {
  if (storageWarningShown) return;
  storageWarningShown = true;
  console.warn(`FLAGORA: ${message}`, error);
}

function preserveRecovery(raw: string) {
  try {
    if (!localStorage.getItem(RECOVERY_KEY)) localStorage.setItem(RECOVERY_KEY, raw);
  } catch (error) {
    warnStorage('Konnte die beschädigten lokalen Daten nicht sichern.', error);
  }
}

export function loadStore(): Store {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch (error) {
    warnStorage('Lokaler Speicher ist nicht verfügbar; der Fortschritt wird in dieser Sitzung nicht gespeichert.', error);
    return defaultStore();
  }
  if (!raw) return defaultStore();

  try {
    const parsed: unknown = JSON.parse(raw);
    const sanitized = sanitizeStore(parsed);
    if (JSON.stringify(parsed) !== JSON.stringify(sanitized)) preserveRecovery(raw);
    return sanitized;
  } catch (error) {
    preserveRecovery(raw);
    warnStorage('Gespeicherte Daten waren ungültig; ein Wiederherstellungsexemplar wurde, wenn möglich, gesichert.', error);
    return defaultStore();
  }
}

export function saveStore(s: Store) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch (error) {
    warnStorage('Fortschritt konnte nicht gespeichert werden.', error);
  }
}

export function loadAccountStoreCache(userId: string): AccountStoreCache | null {
  try {
    const raw = localStorage.getItem(accountStorageKey(userId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed)
      || parsed.version !== 1
      || parsed.userId !== userId
      || typeof parsed.revision !== 'number'
      || !Number.isSafeInteger(parsed.revision)
      || parsed.revision < 0
      || typeof parsed.pending !== 'boolean'
      || !isRecord(parsed.store)
    ) return null;
    return {
      userId,
      revision: parsed.revision,
      pending: parsed.pending,
      store: sanitizeStore(parsed.store),
    };
  } catch (error) {
    warnStorage('Der lokale Kontospielstand konnte nicht geladen werden.', error);
    return null;
  }
}

export function saveAccountStoreCache(userId: string, store: Store, revision: number, pending: boolean) {
  try {
    localStorage.setItem(accountStorageKey(userId), JSON.stringify({ version: 1, userId, revision, pending, store }));
  } catch (error) {
    warnStorage('Der lokale Kontospielstand konnte nicht gesichert werden.', error);
  }
}

export function resetStore(): Store {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(RECOVERY_KEY);
  } catch (error) {
    warnStorage('Lokale Daten konnten nicht gelöscht werden.', error);
  }
  return defaultStore();
}
