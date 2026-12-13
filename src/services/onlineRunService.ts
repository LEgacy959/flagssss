import type { Continent, Country } from '../data/countries';
import type { Difficulty } from '../lib/storage';
import type { GameConfig, ModeId, Question } from '../lib/game.ts';
import { supabase } from '../lib/supabase';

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
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('run-start', { body: { config, clientRunId } });
  if (error) throw error;
  return parseTicket(data);
}

export async function submitOnlineAnswer(sessionId: string, index: number, guessType: 'text' | 'choice' | 'skip', guess: string | null): Promise<OnlineAnswerResult> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('run-answer', { body: { sessionId, index, guessType, guess } });
  if (error) {
    await throwIfRunOver(error);
    throw error;
  }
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
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('run-hint', { body: { sessionId, index, maxHints } });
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

export async function markOnlineQuestionReady(sessionId: string, index: number): Promise<Question> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('run-next', { body: { sessionId, index } });
  if (error) {
    await throwIfRunOver(error);
    throw error;
  }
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
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('run-submit', { body: { sessionId } });
  if (error) throw error;
  if (!isRecord(data) || data.verified !== true || !isRecord(data.result) || typeof data.result.score !== 'number') {
    throw new Error('Der Server konnte das Spielergebnis nicht verifizieren.');
  }
  if (data.xp !== null && (typeof data.xp !== 'number' || !Number.isSafeInteger(data.xp) || data.xp < 0)) {
    throw new Error('Der Server hat ungültige Konto-XP zurückgegeben.');
  }
  return { score: data.result.score, xp: data.xp };
}
