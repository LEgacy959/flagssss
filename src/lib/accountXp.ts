import type { GameConfig } from './game';
import { levelInfo, rankFor } from './progress';

/**
 * Runs that count for the account: every mode and difficulty played through the server-side
 * run flow. Training rounds (fixed country lists) stay local and never count. Must stay in line
 * with award_verified_run_xp (supabase/migrations/20261213150000_account_progress_server.sql).
 */
export function isAccountXpConfig(config: GameConfig): boolean {
  return !config.fixedIsos;
}

/** Level of an account, derived only from the account's stored total XP. */
export function accountLevel(totalXp: number) {
  if (!Number.isSafeInteger(totalXp) || totalXp < 0) throw new Error('Ungültige Konto-XP.');
  return levelInfo(totalXp);
}

/** Level, progress to the next level and rank, all derived from the stored account total. */
export function accountProgress(totalXp: number) {
  const level = accountLevel(totalXp);
  return {
    totalXp,
    level: level.level,
    current: level.current,
    need: level.need,
    remaining: level.need - level.current,
    pct: level.pct,
    rank: rankFor(level.level),
  };
}

/** Short German status of the account XP for navigation and dashboards. Never uses local XP. */
export function accountXpLabel(state: { status: 'off' | 'loading' | 'ready' | 'error'; totalXp: number | null }, regularAccount: boolean): string {
  if (!regularAccount) return 'Für Konto-XP anmelden';
  if (state.status === 'ready' && state.totalXp !== null) {
    const progress = accountProgress(state.totalXp);
    return `Level ${progress.level} · ${progress.rank.name}`;
  }
  if (state.status === 'loading') return 'Konto-XP werden geladen …';
  return 'Konto-XP nicht verfügbar';
}
