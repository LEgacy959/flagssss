import type { Continent, Country } from '../data/countries';
import type { Difficulty } from '../lib/storage';
import type { GameConfig, ModeId, Question } from '../lib/game.ts';
import { nowMs, OnlineCall, recordOnlineTiming } from '../lib/onlineTiming';
import { supabase } from '../lib/supabase';

/** Upper bound for one answer or question request; the server allows 10 s for the flag download. */
const REQUEST_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 300;

/** Calls an Edge Function and records round-trip and server time. */
async function invokeTimed(call: OnlineCall, body: Record<string, unknown>, timeout?: number) {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const started = nowMs();
  const result = await supabase.functions.invoke(call, timeout ? { body, timeout } : { body });
  recordOnlineTiming(call, nowMs() - started, result.response?.headers.get('server-timing'), !result.error);
  return result;
}

/** Network failures, timeouts and 5xx answers may be retried; 4xx answers are final. */
export function isRetryableError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  if (error.name === 'FunctionsFetchError' || error.name === 'FunctionsRelayError') return true;
  const response = error.context;
  return error.name === 'FunctionsHttpError' && response instanceof Response && response.status >= 500;
}

/**
 * Runs an idempotent request with one retry after transient failures. Only for run-answer (the same
 * input for the same index returns the stored result) and run-next (re-issuing the current question
 * keeps its server start time).
 */
async function withRetry<T>(request: () => Promise<T>, retries: number): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      if (attempt >= retries || !isRetryableError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

export interface OnlineRunTicket {
  sessionId: string;
  expiresAt: string;
  config: GameConfig;
  questionCount: number | null;
  /** Time Attack: remaining time measured from the server-side session start; null for other modes. */
  endsInMs: number | null;
  question: Question;
}

/** The server ended the run (no lives left or time is up); the round has to finish. */
export class OnlineRunOverError extends Error {}

/** Turns a 409 "run-over" answer of run-answer/run-next into an OnlineRunOverError. */
async function throwIfRunOver(error: unknown): Promise<void> {
  const response = isRecord(error) ? error.context : undefined;
  if (!(response instanceof Response) || response.status !== 409) return;
  const body: unknown = await response.clone().json().catch(() => null);
  if (isRecord(body) && body.code === 'run-over') {
    throw new OnlineRunOverError(typeof body.error === 'string' && body.error.length <= 200 ? body.error : 'Die Runde ist beendet.');
  }
}

export interface OnlineAnswerResult {
  index: number;
  correct: boolean;
  gained: number;
  score: number;
  combo: number;
  bestCombo: number;
  answerMs: number;
  answerCountry: { de: string; en: string };
}

export interface OnlineHintResult {
  hintCount: number;
  hint: { de: string; en: string };
}

const MODES: readonly ModeId[] = ['world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'];
const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard', 'expert'];
const CONTINENTS: readonly Continent[] = ['EU', 'AS', 'AF', 'NA', 'SA', 'OC'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseConfig(value: Record<string, unknown>): GameConfig {
  if (!MODES.includes(value.mode as ModeId) || !DIFFICULTIES.includes(value.difficulty as Difficulty) || typeof value.includeTerritories !== 'boolean') {
    throw new Error('Der Server hat eine ungültige Spielkonfiguration zurückgegeben.');
  }
  const mode = value.mode as ModeId;
  const difficulty = value.difficulty as Difficulty;
  let continent: Continent | undefined;
  if (mode === 'continent') {
    if (!CONTINENTS.includes(value.continent as Continent)) throw new Error('Der Server hat einen ungültigen Kontinent zurückgegeben.');
    continent = value.continent as Continent;
  }
  let duration: 60 | 120 | undefined;
  if (mode === 'time') {
    if (value.duration !== 60 && value.duration !== 120) throw new Error('Der Server hat eine ungültige Zeitvorgabe zurückgegeben.');
    duration = value.duration;
  }
  if (mode === 'daily' && (typeof value.daily !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.daily))) {
    throw new Error('Der Server hat ein ungültiges Daily-Datum zurückgegeben.');
  }
  return {
    mode,
    difficulty,
    includeTerritories: value.includeTerritories,
    continent,
    duration,
    daily: mode === 'daily' ? value.daily as string : undefined,
  };
}

function parseQuestion(value: unknown): Question {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (
    !isRecord(value)
    || 'iso' in value
    || 'answerIso' in value
    || typeof value.id !== 'string'
    || !uuid.test(value.id)
    || typeof value.flagData !== 'string'
    || value.flagData.length > 180_000
    || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.flagData)
    || !CONTINENTS.includes(value.continent as Continent)
  ) throw new Error('Der Server hat eine ungültige Frage zurückgegeben.');
  const country: Country = {
    iso: value.id,
    en: '',
    de: '',
    continent: value.continent as Continent,
    tier: 1,
    territory: false,
    aliases: [],
    flag: value.flagData,
    flagHi: value.flagData,
  };
  let options: Question['options'];
  if (value.options !== undefined) {
    if (!Array.isArray(value.options) || value.options.length !== 4) throw new Error('Der Server hat ungültige Antwortoptionen zurückgegeben.');
    options = value.options.map((option) => {
      if (
        !isRecord(option)
        || 'iso' in option
        || 'answerIso' in option
        || typeof option.id !== 'string'
        || !uuid.test(option.id)
        || typeof option.en !== 'string'
        || !option.en.length
        || option.en.length > 128
        || typeof option.de !== 'string'
        || !option.de.length
        || option.de.length > 128
      ) throw new Error('Der Server hat ungültige Antwortoptionen zurückgegeben.');
      return {
        iso: option.id,
        en: option.en,
        de: option.de,
        continent: country.continent,
        tier: 1,
        territory: false,
        aliases: [],
        flag: '',
        flagHi: '',
      };
    });
    if (new Set(options.map((option) => option.iso)).size !== options.length) throw new Error('Der Server hat ungültige Antwortoptionen zurückgegeben.');
  }
  return { country, options };
}

function parseTicket(value: unknown): OnlineRunTicket {
  if (!isRecord(value) || typeof value.sessionId !== 'string' || typeof value.expiresAt !== 'string' || !isRecord(value.config) || !('question' in value)) {
    throw new Error('Der Server hat ein ungültiges Run-Ticket zurückgegeben.');
  }
  const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!sessionId.test(value.sessionId) || Number.isNaN(Date.parse(value.expiresAt))) throw new Error('Der Server hat ein ungültiges Run-Ticket zurückgegeben.');
  let questionCount: number | null;
  if (value.questionCount === null) questionCount = null;
  else if (typeof value.questionCount === 'number' && Number.isInteger(value.questionCount) && value.questionCount >= 1 && value.questionCount <= 500) {
    questionCount = value.questionCount;
  } else throw new Error('Der Server hat eine ungültige Fragenanzahl zurückgegeben.');
  let endsInMs: number | null = null;
  if (value.endsInMs !== undefined && value.endsInMs !== null) {
    if (typeof value.endsInMs !== 'number' || !Number.isFinite(value.endsInMs) || value.endsInMs < 0 || value.endsInMs > 7_200_000) {
      throw new Error('Der Server hat eine ungültige Restzeit zurückgegeben.');
    }
    endsInMs = value.endsInMs;
  }
  return {
    sessionId: value.sessionId,
    expiresAt: value.expiresAt,
    config: parseConfig(value.config),
    questionCount,
    endsInMs,
    question: parseQuestion(value.question),
  };
}

export async function startOnlineRun(config: GameConfig, clientRunId: string): Promise<OnlineRunTicket> {
  const { data, error } = await invokeTimed('run-start', { config, clientRunId });
  if (error) throw error;
  return parseTicket(data);
}

/**
 * Sends an answer. Transient failures are retried once with the identical input, which the server
 * treats as the same answer; a retry can therefore never record a second, different answer.
 */
export async function submitOnlineAnswer(
  sessionId: string,
  index: number,
  guessType: 'text' | 'choice' | 'skip',
  guess: string | null,
  retries = 1,
): Promise<OnlineAnswerResult> {
  const data = await withRetry(async () => {
    const result = await invokeTimed('run-answer', { sessionId, index, guessType, guess }, REQUEST_TIMEOUT_MS);
    if (result.error) {
      await throwIfRunOver(result.error);
      throw result.error;
    }
    return result.data as unknown;
  }, retries);
  if (
    !isRecord(data) ||
    !Number.isInteger(data.index) ||
    typeof data.correct !== 'boolean' ||
    typeof data.gained !== 'number' ||
    typeof data.score !== 'number' ||
    typeof data.combo !== 'number' ||
    typeof data.bestCombo !== 'number' ||
    typeof data.answerMs !== 'number' ||
    !isRecord(data.answerCountry) ||
    typeof data.answerCountry.de !== 'string' ||
    typeof data.answerCountry.en !== 'string'
  ) {
    throw new Error('Der Server hat keine gültige Antwortauswertung zurückgegeben.');
  }
  return {
    index: data.index as number,
    correct: data.correct,
    gained: data.gained,
    score: data.score,
    combo: data.combo,
    bestCombo: data.bestCombo,
    answerMs: data.answerMs,
    answerCountry: { de: data.answerCountry.de, en: data.answerCountry.en },
  };
}

export async function useOnlineHint(sessionId: string, index: number, maxHints: number): Promise<OnlineHintResult> {
  const { data, error } = await invokeTimed('run-hint', { sessionId, index, maxHints }, REQUEST_TIMEOUT_MS);
  if (error) throw error;
  if (
    !isRecord(data)
    || !Number.isInteger(data.hintCount)
    || !isRecord(data.hint)
    || typeof data.hint.de !== 'string'
    || typeof data.hint.en !== 'string'
  ) throw new Error('Der Server hat keinen gültigen Hinweis bestätigt.');
  return { hintCount: data.hintCount as number, hint: { de: data.hint.de, en: data.hint.en } };
}

/** Asks the server to issue question `index`; the server starts its answer clock for it now. */
export async function markOnlineQuestionReady(sessionId: string, index: number, retries = 1): Promise<Question> {
  const data = await withRetry(async () => {
    const result = await invokeTimed('run-next', { sessionId, index }, REQUEST_TIMEOUT_MS);
    if (result.error) {
      await throwIfRunOver(result.error);
      throw result.error;
    }
    return result.data as unknown;
  }, retries);
  if (!isRecord(data) || data.index !== index || !('question' in data)) {
    throw new Error('Der Server hat die nächste Frage nicht bestätigt.');
  }
  return parseQuestion(data.question);
}

export interface OnlineRunSubmission {
  score: number;
  /** XP stored for this run in the account ledger; null when the run earns no account XP. */
  xp: number | null;
}

export async function submitOnlineRun(sessionId: string): Promise<OnlineRunSubmission> {
  const { data, error } = await invokeTimed('run-submit', { sessionId });
  if (error) throw error;
  if (!isRecord(data) || data.verified !== true || !isRecord(data.result) || typeof data.result.score !== 'number') {
    throw new Error('Der Server konnte das Spielergebnis nicht verifizieren.');
  }
  if (data.xp !== null && (typeof data.xp !== 'number' || !Number.isSafeInteger(data.xp) || data.xp < 0)) {
    throw new Error('Der Server hat ungültige Konto-XP zurückgegeben.');
  }
  return { score: data.result.score, xp: data.xp };
}
