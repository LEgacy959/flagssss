import { Profile, RunRecord } from './storage';

export const xpForLevel = (level: number) => Math.round(100 * Math.pow(level, 1.5));

export function levelInfo(xp: number) {
  let level = 1;
  let remaining = xp;
  while (remaining >= xpForLevel(level)) {
    remaining -= xpForLevel(level);
    level++;
  }
  const need = xpForLevel(level);
  return { level, current: remaining, need, pct: remaining / need };
}

export const RANKS = [
  { min: 1, name: 'Bronze', color: '#cd7f32' },
  { min: 5, name: 'Silber', color: '#c0c0c0' },
  { min: 10, name: 'Gold', color: '#fbbf24' },
  { min: 15, name: 'Platin', color: '#67e8f9' },
  { min: 25, name: 'Diamant', color: '#a78bfa' },
  { min: 40, name: 'Meister', color: '#f472b6' },
];

export const rankFor = (level: number) => [...RANKS].reverse().find((r) => level >= r.min)!;

export const TITLES = [
  { level: 1, name: 'Neuling' },
  { level: 3, name: 'Entdecker' },
  { level: 6, name: 'Weltreisender' },
  { level: 10, name: 'Kartograf' },
  { level: 15, name: 'Flaggenkenner' },
  { level: 20, name: 'Vexillologe' },
  { level: 30, name: 'Globetrotter' },
  { level: 40, name: 'Flaggenmeister' },
];

export const unlockedTitles = (level: number) => TITLES.filter((t) => level >= t.level);

export interface Achievement {
  id: string;
  name: string;
  desc: string;
  check: (p: Profile, run?: RunRecord) => boolean;
}

const knownCount = (p: Profile) => Object.values(p.perCountry).filter((s) => s.correct > 0).length;

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first', name: 'Erste Schritte', desc: 'Schließe deine erste Runde ab.', check: (p) => p.history.length >= 1 },
  { id: 'q100', name: 'Hundertschaft', desc: 'Beantworte 100 Fragen.', check: (p) => p.totals.questions >= 100 },
  { id: 'q1000', name: 'Marathon', desc: 'Beantworte 1000 Fragen.', check: (p) => p.totals.questions >= 1000 },
  { id: 'streak10', name: 'Heiß gelaufen', desc: 'Erreiche eine 10er-Serie.', check: (p) => p.totals.bestStreak >= 10 },
  { id: 'streak25', name: 'Unaufhaltsam', desc: 'Erreiche eine 25er-Serie.', check: (p) => p.totals.bestStreak >= 25 },
  { id: 'perfect', name: 'Makellos', desc: 'Runde mit mindestens 10 richtigen und 0 Fehlern.', check: (_p, r) => !!r && r.wrong === 0 && r.correct >= 10 },
  { id: 'known25', name: 'Weltenbummler', desc: 'Erkenne 25 verschiedene Länder.', check: (p) => knownCount(p) >= 25 },
  { id: 'known100', name: 'Atlas', desc: 'Erkenne 100 verschiedene Länder.', check: (p) => knownCount(p) >= 100 },
  { id: 'daily', name: 'Tagesroutine', desc: 'Schließe eine Daily Challenge ab.', check: (p) => p.history.some((h) => h.mode === 'daily') },
  { id: 'dayStreak3', name: 'Dranbleiber', desc: 'Spiele 3 Tage in Folge.', check: (p) => p.dayStreak >= 3 },
  { id: 'dayStreak7', name: 'Wochenprofi', desc: 'Spiele 7 Tage in Folge.', check: (p) => p.dayStreak >= 7 },
  { id: 'expert', name: 'Adleraugen', desc: 'Schaffe im Experten-Modus 10 richtige Antworten.', check: (_p, r) => !!r && r.difficulty === 'expert' && r.correct >= 10 },
  { id: 'score5000', name: 'Punktejäger', desc: 'Erreiche 5000 Punkte in einer Runde.', check: (p) => p.totals.bestScore >= 5000 },
];

export function checkAchievements(p: Profile, run?: RunRecord): Achievement[] {
  return ACHIEVEMENTS.filter((a) => !p.achievements.includes(a.id) && a.check(p, run));
}

export function xpForRun(run: { correct: number; difficulty: string; bestCombo: number; daily?: string }) {
  const mult = { easy: 1, medium: 1.3, hard: 1.7, expert: 2.2 }[run.difficulty as 'easy'] ?? 1;
  return Math.round((run.correct * 10 + run.bestCombo * 3 + (run.daily ? 50 : 0)) * mult);
}
