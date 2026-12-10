import type { Continent } from '../data/countries';
import type { Difficulty } from '../lib/storage';
import type { GameConfig, ModeId, Question } from '../lib/game.ts';
import { COUNTRY_BY_ISO } from '../data/countries';
import { supabase } from '../lib/supabase';

export interface OnlineRunTicket {
  sessionId: string;
  expiresAt: string;
  config: GameConfig;
  questionCount: number | null;
  question: Question;
}

export interface OnlineAnswerResult {
  index: number;
  correct: boolean;
  gained: number;
  score: number;
  combo: number;
  bestCombo: number;
  answerMs: number;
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
  if (!isRecord(value) || typeof value.iso !== 'string') throw new Error('Der Server hat eine ungültige Frage zurückgegeben.');
  const country = COUNTRY_BY_ISO[value.iso];
  if (!country) throw new Error('Der Server hat ein unbekanntes Land zurückgegeben.');
  let options: Question['options'];
  if (value.options !== undefined) {
    if (!Array.isArray(value.options)) throw new Error('Der Server hat ungültige Antwortoptionen zurückgegeben.');
    options = value.options.map((option) => {
      if (typeof option !== 'string' || !COUNTRY_BY_ISO[option]) throw new Error('Der Server hat ungültige Antwortoptionen zurückgegeben.');
      return COUNTRY_BY_ISO[option];
    });
    if (options.length !== 4 || !options.some((option) => option.iso === country.iso)) {
      throw new Error('Der Server hat ungültige Antwortoptionen zurückgegeben.');
    }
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
  return {
    sessionId: value.sessionId,
    expiresAt: value.expiresAt,
    config: parseConfig(value.config),
    questionCount,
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
  if (error) throw error;
  if (
    !isRecord(data) ||
    !Number.isInteger(data.index) ||
    typeof data.correct !== 'boolean' ||
    typeof data.gained !== 'number' ||
    typeof data.score !== 'number' ||
    typeof data.combo !== 'number' ||
    typeof data.bestCombo !== 'number' ||
    typeof data.answerMs !== 'number'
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
  };
}

export async function useOnlineHint(sessionId: string, index: number, maxHints: number): Promise<number> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('run-hint', { body: { sessionId, index, maxHints } });
  if (error) throw error;
  if (!isRecord(data) || !Number.isInteger(data.hintCount)) throw new Error('Der Server hat keinen gültigen Hinweis bestätigt.');
  return data.hintCount as number;
}

export async function markOnlineQuestionReady(sessionId: string, index: number): Promise<Question> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('run-next', { body: { sessionId, index } });
  if (error) throw error;
  if (!isRecord(data) || data.index !== index || !('question' in data)) {
    throw new Error('Der Server hat die nächste Frage nicht bestätigt.');
  }
  return parseQuestion(data.question);
}

export async function submitOnlineRun(sessionId: string) {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('run-submit', { body: { sessionId } });
  if (error) throw error;
  if (!isRecord(data) || data.verified !== true || !isRecord(data.result) || typeof data.result.score !== 'number') {
    throw new Error('Der Server konnte das Spielergebnis nicht verifizieren.');
  }
  return data.result.score;
}
