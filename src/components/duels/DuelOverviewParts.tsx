import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Globe2, Map as MapIcon, Play, Timer, X } from 'lucide-react';
import { Avatar } from '../Avatar';
import { AVATAR_STYLES } from '../../services/profileService';
import type { DuelState } from '../../services/duelService';
import type { FriendProfile } from '../../services/friendsService';
import { duelProgress, duelStatus, DuelTone, regionLabel } from '../../lib/duelOverview';

const TONE_BADGE: Record<DuelTone, string> = {
  live: 'border-duel-300/30 bg-duel-500/20 text-duel-100',
  waiting: 'border-white/10 bg-white/[0.06] text-slate-300',
  invite: 'border-amber-300/30 bg-amber-400/15 text-amber-100',
  won: 'border-emerald-300/30 bg-emerald-400/15 text-emerald-200',
  lost: 'border-rose-300/30 bg-rose-400/15 text-rose-200',
  neutral: 'border-white/10 bg-white/[0.06] text-slate-400',
};

const TONE_BAR: Record<DuelTone, string> = {
  live: 'bg-duel-400',
  waiting: 'bg-slate-500',
  invite: 'bg-amber-300',
  won: 'bg-emerald-400',
  lost: 'bg-rose-400',
  neutral: 'bg-slate-500',
};

export function StatCard({ icon, value, label, accent }: { icon: ReactNode; value: number; label: string; accent: string }) {
  return (
    <div className="duel-surface flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-white/[0.08] bg-ink-900/70 p-3 transition hover:border-white/15 sm:flex-row sm:items-center sm:gap-4 sm:p-4">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full sm:h-12 sm:w-12 ${accent}`} aria-hidden="true">{icon}</span>
      <span className="min-w-0">
        <span className="block font-display text-2xl font-bold leading-none sm:text-3xl tabular-nums text-white">{value}</span>
        <span className="mt-1 block text-xs text-slate-400 sm:text-sm">{label}</span>
      </span>
    </div>
  );
}

/** Segmented bar: share of playing time used for running duels, full for decided ones. */
export function SegmentBar({ value, tone, label }: { value: number; tone: DuelTone; label: string }) {
  const segments = 8;
  const filled = Math.round(Math.min(1, Math.max(0, value)) * segments);
  return (
    <div className="flex w-full max-w-[13rem] gap-1" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      {Array.from({ length: segments }, (_, index) => (
        <span key={index} className={`h-1.5 flex-1 rounded-full ${index < filled ? TONE_BAR[tone] : 'bg-white/10'}`} />
      ))}
    </div>
  );
}

export function DuelCard({
  duel,
  friend,
  now,
  busy,
  onAccept,
  onDecline,
  onCancel,
}: {
  duel: DuelState;
  friend?: FriendProfile;
  now: number;
  busy: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onCancel: () => void;
}) {
  const status = duelStatus(duel, now);
  const progress = duelProgress(duel, now);
  const leading = duel.my_score > duel.opponent_score;
  const trailing = duel.my_score < duel.opponent_score;
  const showScore = duel.status !== 'pending' && duel.status !== 'declined' && duel.status !== 'expired' && duel.status !== 'cancelled';
  const RegionIcon = duel.region === 'ALL' ? Globe2 : MapIcon;

  return (
    <article
      aria-label={`Duell gegen ${duel.opponent_name}: ${status.label}`}
      className={`duel-surface group relative grid gap-4 overflow-hidden rounded-2xl border bg-ink-900/70 p-4 transition duration-200 hover:border-duel-300/30 hover:shadow-[0_0_32px_-12px_rgb(var(--duel-glow)_/_0.6)] sm:grid-cols-2 sm:p-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] lg:items-center ${
        status.tone === 'invite' ? 'border-amber-300/25' : status.tone === 'live' ? 'border-duel-300/20' : 'border-white/[0.08]'
      }`}
    >
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-duel-500/[0.07] to-transparent" />

      <div className="relative flex min-w-0 items-center gap-3 lg:border-r lg:border-duel-300/15 lg:pr-4">
        <Avatar username={duel.opponent_name} avatarKey={friend?.avatar_key ?? AVATAR_STYLES[0].key} avatarPath={friend?.avatar_path ?? null} />
        <span className="min-w-0">
          <span className="block truncate font-display text-lg font-bold text-white">{duel.opponent_name}</span>
          <span className="block truncate text-xs text-slate-400">{duel.is_challenger ? 'Von dir herausgefordert' : 'Hat dich herausgefordert'}</span>
        </span>
      </div>

      <dl className="relative flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-slate-200 sm:flex-col sm:justify-center">
        <div className="flex items-center gap-2"><dt className="sr-only">Kontinent</dt><RegionIcon size={16} className="text-duel-200" aria-hidden="true" /><dd>{regionLabel(duel.region)}</dd></div>
        <div className="flex items-center gap-2"><dt className="sr-only">Spielzeit</dt><Timer size={16} className="text-duel-200" aria-hidden="true" /><dd>{duel.duration} Sekunden</dd></div>
      </dl>

      <div className="relative flex flex-col items-start gap-2 lg:items-center">
        {showScore && (
          <div className="flex items-baseline gap-3 font-display text-3xl font-bold tabular-nums" aria-label={`Du ${duel.my_score}, ${duel.opponent_name} ${duel.opponent_score}`}>
            <span className={leading ? 'text-emerald-400' : 'text-white'}>{duel.my_score}</span>
            <span className="text-xl text-slate-500" aria-hidden="true">–</span>
            <span className={trailing ? 'text-rose-300' : 'text-white'}>{duel.opponent_score}</span>
          </div>
        )}
        <span className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${TONE_BADGE[status.tone]}`}>{status.label}</span>
        {(duel.status === 'running' || showScore) && <SegmentBar value={progress} tone={status.tone} label={duel.status === 'running' ? 'Verstrichene Spielzeit' : 'Duell abgeschlossen'} />}
      </div>

      <div className="relative flex flex-wrap items-center gap-2 sm:justify-end">
        {duel.status === 'pending' && !duel.is_challenger && (
          <>
            <button type="button" className="duel-cta inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-gradient-to-r from-duel-500 to-duelend px-4 text-sm font-semibold text-white shadow-[0_0_20px_-6px_rgb(var(--duel-glow)_/_0.8)] transition hover:from-duel-400 hover:to-duelend/85 disabled:opacity-50" disabled={busy} onClick={onAccept}>
              <Check size={16} /> Annehmen
            </button>
            <button type="button" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/15 px-4 text-sm font-semibold text-slate-200 transition hover:border-rose-300/40 hover:text-rose-100 disabled:opacity-50" disabled={busy} onClick={onDecline}>
              <X size={16} /> Ablehnen
            </button>
          </>
        )}
        {duel.status === 'pending' && duel.is_challenger && (
          <button type="button" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/15 px-4 text-sm font-semibold text-slate-200 transition hover:border-white/30 disabled:opacity-50" disabled={busy} onClick={onCancel}>
            Zurückziehen
          </button>
        )}
        <Link
          to={`/duels/${duel.id}`}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-4 text-sm font-semibold transition ${
            duel.status === 'running' ? 'border-duel-300/50 bg-duel-500/20 text-white hover:bg-duel-500/30' : 'border-duel-300/30 text-slate-100 hover:border-duel-300/60 hover:bg-duel-500/10'
          }`}
        >
          {duel.status === 'running' ? <><Play size={15} fill="currentColor" /> Weiterspielen</> : <>Ansicht <ArrowRight size={15} /></>}
        </Link>
      </div>
    </article>
  );
}

export function ActionCard({ icon, title, text, tone, children }: { icon: ReactNode; title: string; text: string; tone: 'violet' | 'blue'; children: ReactNode }) {
  const styles = tone === 'violet'
    ? 'border-duel-400/40 from-duel-600/25 via-ink-900/80 to-ink-900/80 hover:border-duel-300/70 hover:shadow-[0_0_36px_-10px_rgb(var(--duel-glow)_/_0.7)]'
    : 'border-duelalt-400/40 from-duelalt-600/20 via-ink-900/80 to-ink-900/80 hover:border-duelalt-300/70 hover:shadow-[0_0_36px_-10px_rgb(var(--duelalt-glow)_/_0.6)]';
  return (
    <div className={`duel-surface group relative flex items-center gap-4 overflow-hidden rounded-2xl border bg-gradient-to-r p-5 transition duration-200 sm:p-6 ${styles}`}>
      <span aria-hidden="true" className={`grid h-14 w-14 shrink-0 place-items-center rounded-2xl ${tone === 'violet' ? 'bg-duel-500/20 text-duel-200' : 'bg-duelalt-500/20 text-duelalt-200'}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-display text-xl font-bold text-white">{title}</span>
        <span className="mt-1 block text-sm text-slate-300">{text}</span>
      </span>
      {children}
    </div>
  );
}
