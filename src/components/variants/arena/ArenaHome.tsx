import { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, Check, ChevronRight, Dumbbell, Flame, Globe2, Medal, Play, Settings2, Target, Trophy } from 'lucide-react';
import { CONTINENTS, Continent } from '../../../data/countries';
import { DIFFICULTIES, GameConfig, MODES, ModeId, shuffle } from '../../../lib/game';
import { FlagThumb } from '../../FlagImage';
import { ModeIcon } from '../../ModeIcon';
import { Empty, Progress } from '../../ui';
import { useAccountSummary } from '../shell';
import { DIFFICULTY_LABEL, formatShortDate, useHomeData } from '../useHomeData';

/** Variant 3 start page: a launcher. Playing comes first, progress is framed as a player card. */
const TILE: Record<ModeId, string> = {
  world: 'from-violet-500/35 via-fuchsia-500/15 to-transparent border-violet-300/25',
  continent: 'from-sky-500/30 via-cyan-500/10 to-transparent border-sky-300/25',
  endless: 'from-pink-500/30 via-rose-500/10 to-transparent border-pink-300/25',
  time: 'from-amber-500/30 via-orange-500/10 to-transparent border-amber-300/25',
  survival: 'from-red-500/30 via-rose-500/10 to-transparent border-red-300/25',
  choice: 'from-emerald-500/30 via-teal-500/10 to-transparent border-emerald-300/25',
  hardcore: 'from-slate-300/20 via-slate-500/10 to-transparent border-slate-300/25',
  daily: 'from-indigo-500/35 via-violet-500/10 to-transparent border-indigo-300/25',
};

export default function ArenaHome() {
  const data = useHomeData();
  const summary = useAccountSummary();
  const navigate = useNavigate();
  const { profile, settings } = data;
  const difficulty = DIFFICULTIES.find((item) => item.id === settings.difficulty);
  const start = (config: GameConfig) => navigate('/game', { state: { config } });
  const startTraining = () => {
    if (!data.mistakes.length) return;
    start(data.config('world', { fixedIsos: shuffle(data.mistakes).slice(0, 20) }));
  };

  return (
    <div className="space-y-10">
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" aria-label="Schnellstart und Spielerkarte">
        <div className="relative isolate overflow-hidden rounded-[2rem] border-2 border-amber-200/20 bg-gradient-to-br from-fuchsia-600/40 via-violet-700/30 to-ink-900 p-6 shadow-[0_8px_0_0_rgba(0,0,0,0.35)] sm:p-8">
          <div className="pointer-events-none absolute -right-6 top-6 -z-10 flex rotate-6 gap-3 opacity-40" aria-hidden="true">
            {data.heroFlags.map((iso, index) => (
              <div key={iso} className={`animate-float rounded-xl border-2 border-white/15 bg-black/20 p-1.5 ${index === 1 ? 'mt-14' : ''}`}>
                <FlagThumb iso={iso} className="h-14 sm:h-20" />
              </div>
            ))}
          </div>
          <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-amber-200">Know the world. Guess the flag.</p>
          <h1 className="mt-3 max-w-md font-display text-4xl font-bold uppercase leading-none tracking-tight text-white sm:text-6xl">
            Bereit, {profile.name}?
          </h1>
          <p className="mt-3 max-w-sm text-sm text-slate-200/80">World Challenge mit 20 Flaggen – sofort los, mit deiner gespeicherten Schwierigkeit.</p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary min-h-14 px-8 text-base" onClick={() => start(data.config('world'))}>
              <Play size={20} fill="currentColor" /> Schnellstart
            </button>
            <Link to="/play" className="btn-ghost">
              <Settings2 size={16} /> {difficulty ? `Schwierigkeit: ${difficulty.label}` : 'Runde anpassen'}
            </Link>
          </div>
        </div>

        <Link to={summary.account.to} aria-label={`Spielerkarte – ${summary.account.aria}`} className="card card-interactive flex flex-col gap-5 !p-6">
          <div className="flex items-center gap-4">
            <span
              className="grid h-16 w-16 shrink-0 place-items-center rounded-full border-4 font-display text-2xl font-bold text-white"
              style={{ borderColor: summary.progress?.rankColor ?? '#64748b', boxShadow: `0 0 24px -6px ${summary.progress?.rankColor ?? '#64748b'}` }}
            >
              {summary.progress ? summary.progress.level : '–'}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-display text-xl font-bold uppercase text-white">{profile.name}</span>
              <span className="block text-xs font-bold uppercase tracking-wider" style={summary.progress ? { color: summary.progress.rankColor } : undefined}>
                <span className={summary.progress ? '' : 'text-slate-400'}>{summary.xpLabel}</span>
              </span>
            </span>
          </div>
          {summary.progress && (
            <div>
              <Progress value={summary.progress.pct} className="h-3" color="from-amber-300 to-pink-400" />
              <div className="mt-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">{Math.round(summary.progress.pct * 100)} % bis Level {summary.progress.level + 1}</div>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Stat icon={<Target size={15} />} label="Quote" value={`${Math.round(data.accuracy * 100)}%`} />
            <Stat icon={<Flame size={15} />} label="Serie" value={profile.totals.bestStreak} />
            <Stat icon={<Globe2 size={15} />} label="Länder" value={`${data.knownCountries.length}/${data.countryCount}`} />
          </div>
        </Link>
      </section>

      <section aria-labelledby="arena-today-title">
        <SectionTitle id="arena-today-title" kicker="Heute" title="Deine Tagesziele" />
        <ul className="grid gap-3 md:grid-cols-3">
          <Goal
            done={data.playedToday}
            icon={<CalendarDays size={22} />}
            title="Daily Challenge"
            text={data.playedToday ? `Erledigt · Bestwert ${data.dailyBest.toLocaleString('de-DE')}` : '10 Flaggen, für alle gleich.'}
            action={<button type="button" className="btn-ghost w-full !min-h-10 !py-2" onClick={() => start(data.config('daily'))}>{data.playedToday ? 'Nochmal' : 'Starten'}</button>}
          />
          <Goal
            done={data.playedAnyToday}
            icon={<Flame size={22} />}
            title="Tages-Serie halten"
            text={data.playedAnyToday ? `Serie gesichert · ${profile.dayStreak} Tage` : profile.dayStreak ? `Spiele heute, um ${profile.dayStreak} Tage zu verlängern.` : 'Spiele eine Runde, um eine Serie zu starten.'}
            action={!data.playedAnyToday ? <button type="button" className="btn-ghost w-full !min-h-10 !py-2" onClick={() => start(data.config('world'))}>Runde spielen</button> : undefined}
          />
          <Goal
            done={data.mistakes.length === 0}
            icon={<Dumbbell size={22} />}
            title="Fehler-Training"
            text={data.mistakes.length ? `${data.mistakes.length} Flaggen warten auf eine Wiederholung.` : 'Keine offenen Fehler gespeichert.'}
            action={data.mistakes.length ? <button type="button" className="btn-ghost w-full !min-h-10 !py-2" onClick={startTraining}>Trainieren</button> : undefined}
          />
        </ul>
      </section>

      <section aria-labelledby="arena-modes-title">
        <SectionTitle id="arena-modes-title" kicker="Alle Modi" title="Wähle deine Arena" link={<Link to="/play" className="text-xs font-bold uppercase tracking-wider text-amber-200 hover:text-amber-100">Runde anpassen</Link>} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {MODES.map((mode) => (
            <article key={mode.id} className={`flex min-h-48 flex-col rounded-3xl border-2 bg-gradient-to-br ${TILE[mode.id]} bg-ink-800/80 p-5 shadow-[0_6px_0_0_rgba(0,0,0,0.3)]`}>
              <div className="mb-3 flex items-start justify-between">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-black/25 text-white"><ModeIcon name={mode.icon} size={24} /></span>
                {mode.id === 'world' && <span className="chip !text-amber-200">Beliebt</span>}
              </div>
              <h3 className="font-display text-lg font-bold uppercase leading-tight text-white">{mode.title}</h3>
              <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-300/80">{mode.desc}</p>
              <div className="mt-4">
                {mode.id === 'continent' ? (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kontinent wählen">
                    {CONTINENTS.map((continent) => (
                      <button key={continent.id} type="button" className="rounded-full border border-white/15 bg-black/20 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:border-sky-200/50 hover:bg-sky-300/20" onClick={() => start(data.config('continent', { continent: continent.id as Continent }))}>
                        {continent.de}
                      </button>
                    ))}
                  </div>
                ) : mode.id === 'time' ? (
                  <div className="grid grid-cols-2 gap-2" role="group" aria-label="Dauer wählen">
                    {([60, 120] as const).map((seconds) => (
                      <button key={seconds} type="button" className="rounded-xl border border-white/15 bg-black/20 py-2 text-xs font-bold text-white transition hover:border-amber-200/50 hover:bg-amber-300/20" onClick={() => start(data.config('time', { duration: seconds }))}>
                        {seconds} Sek.
                      </button>
                    ))}
                  </div>
                ) : (
                  <button type="button" className="flex w-full items-center justify-between rounded-xl bg-white/10 px-3 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-white/20" onClick={() => start(data.config(mode.id))}>
                    Spielen <ChevronRight size={16} />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="arena-history-title">
          <SectionTitle id="arena-history-title" kicker="Match-Historie" title="Letzte Runden" link={<Link to="/stats" className="text-xs font-bold uppercase tracking-wider text-amber-200 hover:text-amber-100">Statistik</Link>} />
          {data.recentRuns.length ? (
            <ul className="space-y-2">
              {data.recentRuns.map((run) => {
                const total = run.correct + run.wrong;
                return (
                  <li key={run.id} className="card flex items-center gap-4 !rounded-2xl !p-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-bold text-white">{run.modeLabel}</span>
                        <span className="text-[10px] uppercase tracking-wider text-slate-500">{formatShortDate(run.date)}</span>
                      </div>
                      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-white/[0.06]" role="img" aria-label={`${run.correct} richtig, ${run.wrong} falsch`}>
                        <span className="bg-emerald-400" style={{ width: `${total ? (run.correct / total) * 100 : 0}%` }} />
                        <span className="bg-rose-400" style={{ width: `${total ? (run.wrong / total) * 100 : 0}%` }} />
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-display text-2xl font-bold tabular-nums text-amber-200">{run.score.toLocaleString('de-DE')}</div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Punkte</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty icon={<Play size={28} />} title="Noch keine Ergebnisse" text="Starte deine erste Runde und deine persönlichen Ergebnisse erscheinen hier." action={<button type="button" className="btn-primary mt-2" onClick={() => start(data.config('world'))}><Play size={16} /> Erste Runde starten</button>} />
          )}
        </section>

        <section aria-labelledby="arena-records-title">
          <SectionTitle id="arena-records-title" kicker="Auf diesem Gerät" title="Rekorde" link={<Link to="/ranking" className="text-xs font-bold uppercase tracking-wider text-amber-200 hover:text-amber-100">Rangliste</Link>} />
          {data.personalBestRuns.length ? (
            <div className="card !p-4">
              <ol className="space-y-2">
                {data.personalBestRuns.map((run, index) => (
                  <li key={`${run.id}-best`} className={`flex items-center gap-3 rounded-2xl p-3 ${index === 0 ? 'bg-amber-300/10' : 'bg-white/[0.03]'}`}>
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${index === 0 ? 'bg-amber-300 text-ink-950' : 'bg-white/10 text-slate-300'}`}>
                      {index === 0 ? <Trophy size={18} /> : <Medal size={18} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-white">{run.modeLabel}</span>
                      <span className="block text-[11px] text-slate-500">{DIFFICULTY_LABEL[run.difficulty] ?? run.difficulty} · {formatShortDate(run.date)}</span>
                    </span>
                    <span className="font-display text-lg font-bold tabular-nums text-white">{run.score.toLocaleString('de-DE')}</span>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-[11px] text-slate-500">Persönliche Bestwerte auf diesem Gerät. Sie fließen nicht in die Cloud-Rangliste ein.</p>
            </div>
          ) : (
            <Empty icon={<Trophy size={28} />} title="Noch keine Rekorde" text="Sobald du gespielt hast, findest du hier deine höchsten Rundenergebnisse auf diesem Gerät." />
          )}
        </section>
      </div>
    </div>
  );
}

function SectionTitle({ id, kicker, title, link }: { id: string; kicker: string; title: string; link?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-pink-300">{kicker}</p>
        <h2 id={id} className="font-display text-2xl font-bold uppercase tracking-tight text-white">{title}</h2>
      </div>
      {link}
    </div>
  );
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <span className="rounded-2xl bg-black/20 px-3 py-2.5 text-center">
      <span className="flex items-center justify-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{icon} {label}</span>
      <span className="mt-0.5 block font-display text-lg font-bold tabular-nums text-white">{value}</span>
    </span>
  );
}

function Goal({ done, icon, title, text, action }: { done: boolean; icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <li className={`card flex flex-col gap-3 !p-5 ${done ? '!border-emerald-300/25' : ''}`}>
      <div className="flex items-center gap-3">
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${done ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-300/15 text-amber-200'}`}>{done ? <Check size={22} /> : icon}</span>
        <span className="min-w-0">
          <span className="block font-display font-bold uppercase text-white">{title}</span>
          <span className="block text-xs text-slate-400">{text}</span>
        </span>
        <span className="sr-only">{done ? 'Erledigt' : 'Offen'}</span>
      </div>
      {action}
    </li>
  );
}
