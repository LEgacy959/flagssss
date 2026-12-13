import type { DuelRegion, DuelState } from '../services/duelService';

/** Presentation helpers for the duel overview. Pure: derived only from the server's duel states. */

export const DUEL_REGIONS: { id: DuelRegion; label: string }[] = [
  { id: 'ALL', label: 'Alle Kontinente' },
  { id: 'EU', label: 'Europa' },
  { id: 'AS', label: 'Asien' },
  { id: 'AF', label: 'Afrika' },
  { id: 'AM', label: 'Amerika' },
  { id: 'OC', label: 'Ozeanien' },
];

export const regionLabel = (region: DuelRegion) => DUEL_REGIONS.find((item) => item.id === region)?.label ?? region;

export type DuelTab = 'active' | 'invites' | 'done';

export function duelTab(duel: DuelState): DuelTab {
  if (duel.status === 'running') return 'active';
  if (duel.status === 'pending') return 'invites';
  return 'done';
}

/** Counts over the duels the server returns (all active ones plus those of the last 24 hours). */
export function duelStats(duels: DuelState[]) {
  const decided = duels.filter((duel) => duel.status === 'finished' || duel.status === 'forfeited');
  return {
    played: decided.length,
    wins: decided.filter((duel) => duel.result === 'won').length,
    losses: decided.filter((duel) => duel.result === 'lost').length,
  };
}

export type DuelTone = 'live' | 'waiting' | 'invite' | 'won' | 'lost' | 'neutral';

export function duelStatus(duel: DuelState, now: number): { label: string; tone: DuelTone } {
  switch (duel.status) {
    case 'pending':
      return duel.is_challenger ? { label: 'Wartet auf Antwort', tone: 'waiting' } : { label: 'Einladung erhalten', tone: 'invite' };
    case 'running': {
      const starts = duel.starts_at ? Date.parse(duel.starts_at) : NaN;
      const ends = duel.ends_at ? Date.parse(duel.ends_at) : NaN;
      if (Number.isFinite(starts) && now < starts) return { label: 'Startet gleich', tone: 'live' };
      if (Number.isFinite(ends)) {
        const left = Math.max(0, Math.ceil((ends - now) / 1000));
        return { label: `Läuft · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, tone: 'live' };
      }
      return { label: 'Läuft', tone: 'live' };
    }
    case 'finished':
      return duel.result === 'won' ? { label: 'Gewonnen', tone: 'won' } : duel.result === 'lost' ? { label: 'Verloren', tone: 'lost' } : { label: 'Unentschieden', tone: 'neutral' };
    case 'forfeited':
      return duel.result === 'won' ? { label: 'Gegner hat aufgegeben', tone: 'won' } : { label: 'Aufgegeben', tone: 'lost' };
    case 'declined':
      return { label: 'Abgelehnt', tone: 'neutral' };
    case 'expired':
      return { label: 'Abgelaufen', tone: 'neutral' };
    default:
      return { label: 'Abgebrochen', tone: 'neutral' };
  }
}

/** Share of the playing time already used (running), 1 for decided duels, 0 otherwise. */
export function duelProgress(duel: DuelState, now: number): number {
  if (duel.status === 'finished' || duel.status === 'forfeited') return 1;
  if (duel.status !== 'running' || !duel.starts_at || !duel.ends_at) return 0;
  const starts = Date.parse(duel.starts_at);
  const ends = Date.parse(duel.ends_at);
  if (!Number.isFinite(starts) || !Number.isFinite(ends) || ends <= starts) return 0;
  return Math.min(1, Math.max(0, (now - starts) / (ends - starts)));
}
