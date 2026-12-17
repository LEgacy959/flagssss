import { CONTINENTS, COUNTRY_BY_ISO, Continent, Country } from '../../../src/data/countries.ts';
import type { GameConfig, ModeId, Question } from '../../../src/lib/game.ts';
import { ApiError } from './http.ts';

const MODES: readonly ModeId[] = ['world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'];
const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'] as const;

export interface StoredQuestion {
  id: string;
  answerIso: string;
  continent: Continent;
  options?: StoredChoice[];
}

export interface StoredChoice {
  id: string;
  iso: string;
}

export interface PublicChoice {
  id: string;
  en: string;
  de: string;
}

export interface PublicQuestion {
  id: string;
  flagData: string;
  continent: Continent;
  options?: PublicChoice[];
}

export interface PublicAnswerResult {
  index: number;
  correct: boolean;
  gained: number;
  score: number;
  combo: number;
  bestCombo: number;
  answerMs: number;
  answerCountry: Pick<Country, 'de' | 'en'>;
}

export interface PublicRunResult {
  runId: string;
  submittedAt: string;
  score: number;
  correct: number;
  totalQuestions: number;
  durationMs: number;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isContinent(value: unknown): value is Continent {
  return CONTINENTS.some((continent) => continent.id === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function legacyUuid(index: number, optionIndex = 0): string {
  const suffix = String(index * 4 + optionIndex + 1).padStart(12, '0');
  return `00000000-0000-4000-8000-${suffix}`;
}

export function toPublicAnswerResult(value: unknown, index: number, country: Country): PublicAnswerResult {
  if (
    !isRecord(value)
    || value.index !== index
    || typeof value.correct !== 'boolean'
    || !Number.isSafeInteger(value.gained)
    || !Number.isSafeInteger(value.score)
    || !Number.isSafeInteger(value.combo)
    || !Number.isSafeInteger(value.bestCombo)
    || !Number.isSafeInteger(value.answerMs)
  ) throw new Error('Gespeichertes Antwortergebnis ist ungültig.');
  return {
    index,
    correct: value.correct,
    gained: value.gained as number,
    score: value.score as number,
    combo: value.combo as number,
    bestCombo: value.bestCombo as number,
    answerMs: value.answerMs as number,
    answerCountry: { de: country.de, en: country.en },
  };
}

export function toPublicRunResult(value: unknown): PublicRunResult {
  if (
    !isRecord(value)
    || typeof (value.run_id ?? value.id) !== 'string'
    || typeof value.submitted_at !== 'string'
    || !Number.isSafeInteger(value.score)
    || !Number.isInteger(value.correct)
    || !Number.isInteger(value.total_questions)
    || !Number.isInteger(value.duration_ms)
  ) throw new Error('Gespeichertes Spielergebnis ist ungültig.');
  return {
    runId: (value.run_id ?? value.id) as string,
    submittedAt: value.submitted_at,
    score: value.score as number,
    correct: value.correct as number,
    totalQuestions: value.total_questions as number,
    durationMs: value.duration_ms as number,
  };
}

export function toStoredQuestions(questions: Question[]): StoredQuestion[] {
  return questions.map((question) => ({
    id: crypto.randomUUID(),
    answerIso: question.country.iso,
    continent: question.country.continent,
    ...(question.options
      ? { options: question.options.map((option) => ({ id: crypto.randomUUID(), iso: option.iso })) }
      : {}),
  }));
}

export function toPublicQuestion(question: StoredQuestion, flagData: string): PublicQuestion {
  const correctCountry = COUNTRY_BY_ISO[question.answerIso];
  if (!correctCountry) throw new Error('Gespeicherte Frage enthält ein ungültiges Land.');
  return {
    id: question.id,
    flagData,
    continent: question.continent,
    ...(question.options
      ? {
          options: question.options.map(({ id, iso }) => {
            const country = COUNTRY_BY_ISO[iso];
            if (!country) throw new Error('Gespeicherte Antwortoption enthält ein ungültiges Land.');
            return { id, en: country.en, de: country.de };
          }),
        }
      : {}),
  };
}

/**
 * Flags of a warm function instance, keyed by ISO code: public images, so sharing them between
 * users is safe. Bounded by count and size; only successful downloads are cached.
 */
const FLAG_CACHE_MAX_ENTRIES = 300;
const FLAG_CACHE_MAX_CHARS = 16 * 1024 * 1024;
const flagCache = new Map<string, string>();
let flagCacheChars = 0;

export function clearFlagCache(): void {
  flagCache.clear();
  flagCacheChars = 0;
}

function rememberFlag(iso: string, data: string): void {
  if (data.length > FLAG_CACHE_MAX_CHARS) return;
  flagCache.set(iso, data);
  flagCacheChars += data.length;
  while (flagCache.size > FLAG_CACHE_MAX_ENTRIES || flagCacheChars > FLAG_CACHE_MAX_CHARS) {
    const [oldest, value] = flagCache.entries().next().value as [string, string];
    flagCache.delete(oldest);
    flagCacheChars -= value.length;
  }
}

export async function flagImageData(answerIso: string): Promise<string> {
  const country = COUNTRY_BY_ISO[answerIso];
  if (!country) throw new Error('Gespeicherte Frage enthält ein ungültiges Land.');
  const cached = flagCache.get(country.iso);
  if (cached !== undefined) return cached;
  const data = await downloadFlag(country.flag);
  rememberFlag(country.iso, data);
  return data;
}

async function downloadFlag(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok || !response.headers.get('content-type')?.toLowerCase().startsWith('image/png')) {
    throw new ApiError('Die Flagge konnte nicht geladen werden.', 502);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 128 * 1024) throw new ApiError('Die Flagge hat eine ungültige Größe.', 502);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}

function configFields(raw: Record<string, unknown>, dailyDate?: string): GameConfig {
  if (!MODES.includes(raw.mode as ModeId)) throw new ApiError('Ungültiger Spielmodus.');
  if (!DIFFICULTIES.includes(raw.difficulty as (typeof DIFFICULTIES)[number])) throw new ApiError('Ungültiger Schwierigkeitsgrad.');
  if (typeof raw.includeTerritories !== 'boolean') throw new ApiError('Gebietsauswahl fehlt.');
  const mode = raw.mode as ModeId;

  let continent: Continent | undefined;
  if (mode === 'continent') {
    const match = CONTINENTS.find((item) => item.id === raw.continent);
    if (!match) throw new ApiError('Ungültiger Kontinent.');
    continent = match.id;
  }
  let duration: 60 | 120 | undefined;
  if (mode === 'time') {
    if (raw.duration !== 60 && raw.duration !== 120) throw new ApiError('Ungültige Zeitvorgabe.');
    duration = raw.duration;
  }
  return {
    mode,
    difficulty: raw.difficulty as GameConfig['difficulty'],
    continent,
    duration,
    includeTerritories: mode === 'daily' ? false : raw.includeTerritories,
    ...(mode === 'daily' && dailyDate ? { daily: dailyDate } : {}),
  };
}

export function parseRequestConfig(value: unknown): GameConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError('Ungültige Spielkonfiguration.');
  const raw = value as Record<string, unknown>;
  if ('fixedIsos' in raw) throw new ApiError('Trainingsrunden können nicht in die Cloud-Rangliste eingereicht werden.');
  return configFields(raw, new Date().toISOString().slice(0, 10));
}

export function parseStoredConfig(value: unknown): GameConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Gespeicherte Konfiguration ist ungültig.');
  const raw = value as Record<string, unknown>;
  const config = configFields(raw, typeof raw.daily === 'string' ? raw.daily : undefined);
  if (config.mode === 'daily' && (typeof config.daily !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(config.daily))) {
    throw new Error('Gespeichertes Daily-Datum ist ungültig.');
  }
  return config;
}

export function parseQuestionList(value: unknown, startIndex = 0): StoredQuestion[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 500) throw new Error('Gespeicherte Fragenliste ist ungültig.');
  return value.map((item, offset) => {
    const index = startIndex + offset;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error('Gespeicherte Frage ist ungültig.');
    const question = item as Record<string, unknown>;
    const legacy = typeof question.answerIso !== 'string';
    const rawAnswerIso = legacy ? question.iso : question.answerIso;
    const answerIso = typeof rawAnswerIso === 'string' ? rawAnswerIso : undefined;
    const answerCountry = answerIso ? COUNTRY_BY_ISO[answerIso] : undefined;
    if (!answerIso || !answerCountry) throw new Error('Gespeicherte Frage enthält ein ungültiges ISO-Kürzel.');

    const id = typeof question.id === 'string' && UUID_PATTERN.test(question.id) ? question.id : legacyUuid(index);
    const continent = isContinent(question.continent) ? question.continent : answerCountry.continent;
    let options: StoredChoice[] | undefined;
    if (question.options !== undefined) {
      if (!Array.isArray(question.options)) throw new Error('Gespeicherte Antwortoptionen sind ungültig.');
      options = question.options.map((option, optionIndex) => {
        if (typeof option === 'string' && legacy && COUNTRY_BY_ISO[option]) {
          return { id: legacyUuid(index, optionIndex + 1), iso: option };
        }
        if (typeof option !== 'object' || option === null || Array.isArray(option)) {
          throw new Error('Gespeicherte Antwortoptionen sind ungültig.');
        }
        const choice = option as Record<string, unknown>;
        if (
          typeof choice.id !== 'string' || !UUID_PATTERN.test(choice.id)
          || typeof choice.iso !== 'string' || !COUNTRY_BY_ISO[choice.iso]
        ) {
          throw new Error('Gespeicherte Antwortoptionen sind ungültig.');
        }
        return { id: choice.id, iso: choice.iso };
      });
      if (options.length !== 4 || !options.some((option) => option.iso === answerIso)
        || new Set(options.map((option) => option.id)).size !== options.length
        || new Set(options.map((option) => option.iso)).size !== options.length) {
        throw new Error('Gespeicherte Antwortoptionen sind ungültig.');
      }
    }
    return { id, answerIso, continent, options };
  });
}
