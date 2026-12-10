import { CONTINENTS, COUNTRY_BY_ISO } from '../data/countries.ts';
import type { Continent } from '../data/countries.ts';
import type { Difficulty, Profile } from './storage.ts';

const MODES = ['world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'] as const;
const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard', 'expert'];
const MAX_COUNTER = 1_000_000_000;

export interface LegacySnapshot {
  version: 1;
  totals: { questions: number; correct: number; wrong: number; bestStreak: number; bestScore: number; timeSum: number; timeCount: number };
  perCountry: Record<string, { seen: number; correct: number; wrong: number }>;
  perContinent: Record<Continent, { correct: number; wrong: number }>;
  perMode: Record<string, { runs: number; questions: number; correct: number; wrong: number; bestScore: number }>;
  history: Array<{
    date: string;
    mode: (typeof MODES)[number];
    continent?: Continent;
    difficulty: Difficulty;
    score: number;
    correct: number;
    wrong: number;
    bestCombo: number;
    averageAnswerSeconds: number;
    daily?: string;
  }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function counter(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_COUNTER) {
    throw new Error(`Ungültige lokale Statistik: ${field}.`);
  }
  return Math.floor(value);
}

function amount(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_COUNTER) {
    throw new Error(`Ungültige lokale Statistik: ${field}.`);
  }
  return value;
}

function parseDate(value: unknown, field: string): string {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new Error(`Ungültiger lokaler Verlauf: ${field}.`);
  return new Date(value).toISOString();
}

function parseDay(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new Error(`Ungültiger lokaler Verlauf: ${field}.`);
  }
  return value;
}

export function sanitizeLegacySnapshot(value: unknown): LegacySnapshot {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.totals) || !isRecord(value.perCountry) || !isRecord(value.perContinent) || !isRecord(value.perMode) || !Array.isArray(value.history)) {
    throw new Error('Das lokale Profil hat ein nicht unterstütztes Format.');
  }
  if (value.history.length > 300 || Object.keys(value.perCountry).length > 500) throw new Error('Das lokale Profil überschreitet die zulässige Größe.');
  const rawPerContinent = value.perContinent;
  const historyItems = value.history;

  const totals = {
    questions: counter(value.totals.questions, 'Fragen'),
    correct: counter(value.totals.correct, 'Richtig'),
    wrong: counter(value.totals.wrong, 'Falsch'),
    bestStreak: counter(value.totals.bestStreak, 'Combo'),
    bestScore: counter(value.totals.bestScore, 'Bestscore'),
    timeSum: amount(value.totals.timeSum, 'Zeit'),
    timeCount: counter(value.totals.timeCount, 'Zeitmessungen'),
  };
  if (totals.correct + totals.wrong > totals.questions) throw new Error('Die lokalen Gesamtstatistiken sind inkonsistent.');

  const perCountry: LegacySnapshot['perCountry'] = {};
  for (const iso of Object.keys(value.perCountry).sort()) {
    const raw = value.perCountry[iso];
    if (!COUNTRY_BY_ISO[iso] || !isRecord(raw)) throw new Error('Die lokalen Länderstatistiken sind ungültig.');
    perCountry[iso] = {
      seen: counter(raw.seen, `${iso}.seen`),
      correct: counter(raw.correct, `${iso}.correct`),
      wrong: counter(raw.wrong, `${iso}.wrong`),
    };
  }

  const perContinent = Object.fromEntries(CONTINENTS.map((item) => {
    const raw = rawPerContinent[item.id];
    if (!isRecord(raw)) throw new Error(`Lokale Kontinentstatistik fehlt: ${item.id}.`);
    return [item.id, { correct: counter(raw.correct, `${item.id}.correct`), wrong: counter(raw.wrong, `${item.id}.wrong`) }];
  })) as LegacySnapshot['perContinent'];

  const perMode: LegacySnapshot['perMode'] = {};
  for (const mode of MODES) {
    const raw = value.perMode[mode];
    if (!isRecord(raw)) throw new Error(`Lokale Modusstatistik fehlt: ${mode}.`);
    perMode[mode] = {
      runs: counter(raw.runs, `${mode}.runs`),
      questions: counter(raw.questions, `${mode}.questions`),
      correct: counter(raw.correct, `${mode}.correct`),
      wrong: counter(raw.wrong, `${mode}.wrong`),
      bestScore: counter(raw.bestScore, `${mode}.bestScore`),
    };
  }

  const history = historyItems.map((item): LegacySnapshot['history'][number] => {
    if (!isRecord(item) || typeof item.mode !== 'string' || !MODES.includes(item.mode as (typeof MODES)[number]) || typeof item.difficulty !== 'string' || !DIFFICULTIES.includes(item.difficulty as Difficulty)) {
      throw new Error('Der lokale Spielverlauf enthält einen ungültigen Modus oder Schwierigkeitsgrad.');
    }
    const correct = counter(item.correct, 'Verlauf.richtig');
    const wrong = counter(item.wrong, 'Verlauf.falsch');
    if (correct + wrong > 500) throw new Error('Eine lokale Runde enthält zu viele Antworten.');
    const continent = item.continent;
    if (continent !== undefined && !CONTINENTS.some((entry) => entry.id === continent)) throw new Error('Der lokale Spielverlauf enthält einen ungültigen Kontinent.');
    const daily = parseDay(item.daily, 'Daily-Datum');
    return {
      date: parseDate(item.date, 'Datum'),
      mode: item.mode as (typeof MODES)[number],
      difficulty: item.difficulty as Difficulty,
      score: counter(item.score, 'Verlauf.Punkte'),
      correct,
      wrong,
      bestCombo: counter(item.bestCombo, 'Verlauf.Combo'),
      averageAnswerSeconds: amount(item.averageAnswerSeconds, 'Verlauf.Antwortzeit'),
      ...(continent ? { continent: continent as Continent } : {}),
      ...(daily ? { daily } : {}),
    };
  });

  return { version: 1, totals, perCountry, perContinent, perMode, history };
}

export function createLegacySnapshot(profile: Profile): LegacySnapshot {
  return sanitizeLegacySnapshot({
    version: 1,
    totals: profile.totals,
    perCountry: profile.perCountry,
    perContinent: profile.perContinent,
    perMode: profile.perMode,
    history: profile.history.map((run) => ({
      date: run.date,
      mode: run.mode,
      continent: run.continent,
      difficulty: run.difficulty,
      score: run.score,
      correct: run.correct,
      wrong: run.wrong,
      bestCombo: run.bestCombo,
      averageAnswerSeconds: run.avgTime,
      daily: run.daily,
    })),
  });
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export async function legacySnapshotHash(snapshot: LegacySnapshot): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stableJson(snapshot)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
