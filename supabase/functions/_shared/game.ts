import { CONTINENTS, COUNTRY_BY_ISO, Continent } from '../../../src/data/countries.ts';
import type { GameConfig, ModeId } from '../../../src/lib/game.ts';
import { ApiError } from './http.ts';

const MODES: readonly ModeId[] = ['world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'];
const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'] as const;

export interface StoredQuestion {
  iso: string;
  options?: string[];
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

export function parseQuestionList(value: unknown): StoredQuestion[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 500) throw new Error('Gespeicherte Fragenliste ist ungültig.');
  return value.map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error('Gespeicherte Frage ist ungültig.');
    const question = item as Record<string, unknown>;
    if (typeof question.iso !== 'string' || !COUNTRY_BY_ISO[question.iso]) throw new Error('Gespeicherte Frage enthält einen ungültigen ISO-Code.');
    let options: string[] | undefined;
    if (question.options !== undefined) {
      if (!Array.isArray(question.options) || question.options.some((option) => typeof option !== 'string' || !COUNTRY_BY_ISO[option])) {
        throw new Error('Gespeicherte Antwortoptionen sind ungültig.');
      }
      options = question.options as string[];
      if (options.length !== 4 || !options.includes(question.iso)) throw new Error('Gespeicherte Antwortoptionen sind ungültig.');
    }
    return { iso: question.iso, options };
  });
}
