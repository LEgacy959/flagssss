import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Award, CalendarDays, Check, ChevronRight, Flame, Globe2, ListOrdered, Play, Target, Trophy } from 'lucide-react';
import { MODES } from '../../../lib/game';
import { features } from '../../../lib/features';
import { FlagThumb } from '../../FlagImage';
import { ModeIcon } from '../../ModeIcon';
import { Empty, Progress } from '../../ui';
import { useAccountSummary } from '../shell';
import { DIFFICULTY_LABEL, DIRECT_START_MODES, formatShortDate, useHomeData } from '../useHomeData';

/** Variant 2 start page: a compact dashboard instead of a hero, every tile backed by real data. */
export default function AtlasHome() {
  const data = useHomeData();
  const shell = useAccountSummary();
  const { profile } = data;
  const longDate = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-white/[0.06] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-200/80">{longDate}</p>
          <h1 className="mt-2 font-display text-3xl font-semibold text-white sm:text-4xl">Willkommen zurück, {profile.name}</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-400">Know the world. Guess the flag. – dein Überblick über Fortschritt, Modi und letzte Runden.</p>
        </div>
        <div className="flex items-center gap-2" aria-hidden="true">
          {data.heroFlags.map((iso) => (
            <FlagThumb key={iso} iso={iso} className="h-10 rounded border border-white/10 shadow-lg shadow-black/30" />
          ))}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Link
          to="/game"
          state={{ config: data.config('daily') }}
          className="card group relative overflow-hidden !p-6 transition hover:border-teal-300/30 lg:col-span-2"
          aria-labelledby="atlas-daily-title"
        >
          <div className="absolute -right-16 -top-20 h-56 w-56 rounded-full border border-teal-300/10" aria-hidden="true" />
          <div className="absolute -right-6 -top-10 h-36 w-36 rounded-full border border-teal-300/10" aria-hidden="true" />
          <div className="relative flex h-full flex-col justify-between gap-6">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-teal-200">
              <CalendarDays size={15} /> Daily Challenge
              {data.playedToday && <span className="inline-flex items-center gap-1 normal-case tracking-normal text-emerald-300"><Check size={14} /> Heute gespielt</span>}
            </div>
            <div>
              <h2 id="atlas-daily-title" className="font-display text-2xl font-semibold text-white sm:text-3xl">10 Flaggen. Für alle gleich.</h2>
              <p className="mt-1 text-sm text-slate-400">
                {data.playedToday ? `Dein Bestwert heute: ${data.dailyBest.toLocaleString('de-DE')} Punkte.` : 'Jeden Tag neu – deine tägliche Herausforderung.'}
              </p>
            </div>
            <span className="inline-flex items-center gap-2 self-start rounded-lg bg-teal-300 px-4 py-2.5 text-sm font-semibold text-ink-950 transition group-hover:bg-teal-200">
              {data.playedToday ? 'Nochmal spielen' : 'Challenge starten'} <ChevronRight size={16} />
            </span>
          </div>
        </Link>

        <section className="card flex flex-col gap-4" aria-labelledby="atlas-level-title">
          <div className="flex items-center justify-between">
            <h2 id="atlas-level-title" className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Level & Rang</h2>
            <Award size={18} className="text-teal-200" />
          </div>
          {shell.progress ? (
            <>
              <div>
                <div className="font-display text-4xl font-semibold text-white">Level {shell.progress.level}</div>
                <div className="mt-1 text-sm font-semibold" style={{ color: shell.progress.rankColor }}>{shell.progress.rankName}</div>
              </div>
              <div>
                <Progress value={shell.progress.pct} color="from-teal-300 to-emerald-200" />
                <div className="mt-2 text-xs text-slate-500">{Math.round(shell.progress.pct * 100)} % bis Level {shell.progress.level + 1}</div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col justify-between gap-4">
              <p className="text-sm text-slate-400">{shell.xpLabel}</p>
              {features.accountXp && !shell.regularAccount && (
                <Link to="/auth" className="btn-ghost self-start text-sm">Anmelden <ArrowRight size={15} /></Link>
              )}
            </div>
          )}
        </section>

        <section className="card" aria-labelledby="atlas-kpi-title">
          <h2 id="atlas-kpi-title" className="mb-4 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Kennzahlen</h2>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
            <Kpi icon={<Target size={15} />} label="Trefferquote" value={`${Math.round(data.accuracy * 100)} %`} />
            <Kpi icon={<Check size={15} />} label="Richtige" value={profile.totals.correct.toLocaleString('de-DE')} />
            <Kpi icon={<Flame size={15} />} label="Beste Serie" value={profile.totals.bestStreak} />
            <Kpi icon={<CalendarDays size={15} />} label="Tages-Serie" value={`${profile.dayStreak} Tage`} />
          </dl>
          <Link to="/stats" className="mt-5 inline-flex items-center gap-1 text-sm text-teal-200 hover:text-teal-100">Alle Statistiken <ArrowRight size={14} /></Link>
        </section>

        <section className="card lg:col-span-2" aria-labelledby="atlas-map-title">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="atlas-map-title" className="font-display text-xl font-semibold text-white">Dein Atlas</h2>
              <p className="text-sm text-slate-400">{data.knownCountries.length} von {data.countryCount} Ländern mindestens einmal richtig erkannt</p>
            </div>
            <Link to="/learn" className="inline-flex items-center gap-1 text-sm text-teal-200 hover:text-teal-100"><Globe2 size={15} /> Länder entdecken</Link>
          </div>
          <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {data.continents.map((continent) => (
              <div key={continent.id}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-300">{continent.name}</span>
                  <span className="tabular-nums text-slate-500">{continent.known} / {continent.total}</span>
                </div>
                <Progress value={continent.pct} className="h-1.5" color="from-teal-300 to-emerald-200" />
              </div>
            ))}
          </div>
          {data.knownCountries.length > 0 && (
            <div className="mt-5 flex flex-wrap gap-1.5 border-t border-white/[0.06] pt-4" aria-label="Zuletzt am häufigsten erkannte Länder">
              {data.knownCountries.slice(0, 18).map((country) => (
                <span key={country.iso} title={country.de}>
                  <FlagThumb iso={country.iso} className="h-6 rounded-sm border border-white/10" />
                </span>
              ))}
            </div>
          )}
        </section>

        <section className="card !p-0 lg:row-span-2" aria-labelledby="atlas-modes-title">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
            <h2 id="atlas-modes-title" className="font-display text-lg font-semibold text-white">Schnellstart</h2>
            <Link to="/play" className="text-xs text-teal-200 hover:text-teal-100">Runde anpassen</Link>
          </div>
          <ul className="divide-y divide-white/[0.05]">
            {MODES.map((mode) => {
              const direct = DIRECT_START_MODES.includes(mode.id);
              return (
                <li key={mode.id}>
                  <Link
                    to={direct ? '/game' : '/play'}
                    state={direct ? { config: data.config(mode.id) } : undefined}
                    className="group flex items-center gap-3 px-5 py-3 transition hover:bg-teal-300/[0.05]"
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/[0.07] text-teal-100"><ModeIcon name={mode.icon} size={17} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-white">{mode.title}</span>
                      <span className="block truncate text-xs text-slate-500">{direct ? mode.desc : 'Auswahl im nächsten Schritt'}</span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-slate-600 transition group-hover:translate-x-0.5 group-hover:text-teal-200" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="lg:col-span-2" aria-labelledby="atlas-recent-title">
          <div className="mb-3 flex items-end justify-between">
            <h2 id="atlas-recent-title" className="font-display text-xl font-semibold text-white">Letzte Runden</h2>
            <Link to="/stats" className="inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white">Verlauf <ArrowRight size={14} /></Link>
          </div>
          {data.recentRuns.length ? (
            <div className="card overflow-x-auto !p-0">
              <table className="w-full min-w-[30rem] text-left text-sm">
                <thead className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th scope="col" className="px-5 py-3 font-semibold">Modus</th>
                    <th scope="col" className="px-3 py-3 font-semibold">Datum</th>
                    <th scope="col" className="px-3 py-3 font-semibold">Richtig / Falsch</th>
                    <th scope="col" className="px-5 py-3 text-right font-semibold">Punkte</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {data.recentRuns.map((run) => (
                    <tr key={run.id}>
                      <td className="px-5 py-3 font-medium text-white">{run.modeLabel}</td>
                      <td className="px-3 py-3 text-slate-400">{formatShortDate(run.date)}</td>
                      <td className="px-3 py-3 tabular-nums text-slate-400"><span className="text-emerald-300">{run.correct}</span> / <span className="text-rose-300">{run.wrong}</span></td>
                      <td className="px-5 py-3 text-right font-display font-semibold tabular-nums text-teal-100">{run.score.toLocaleString('de-DE')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={<Play size={28} />} title="Noch keine Ergebnisse" text="Starte deine erste Runde und deine persönlichen Ergebnisse erscheinen hier." action={<Link to="/play" className="btn-primary mt-2"><Play size={16} /> Erste Runde starten</Link>} />
          )}
        </section>

        <section className="lg:col-span-3" aria-labelledby="atlas-best-title">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 id="atlas-best-title" className="font-display text-xl font-semibold text-white">Deine besten Runden</h2>
              <p className="text-xs text-slate-500">Auf diesem Gerät. Sie fließen nicht in die Cloud-Rangliste ein.</p>
            </div>
            <Link to="/ranking" className="inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white"><ListOrdered size={15} /> Rangliste</Link>
          </div>
          {data.personalBestRuns.length ? (
            <ol className="grid gap-3 sm:grid-cols-3">
              {data.personalBestRuns.map((run, index) => (
                <li key={`${run.id}-best`} className="card flex items-center gap-4">
                  <span className={`font-display text-3xl font-semibold tabular-nums ${index === 0 ? 'text-amber-300' : 'text-slate-600'}`}>{index + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-white">{run.modeLabel}</span>
                    <span className="block text-xs text-slate-500">{DIFFICULTY_LABEL[run.difficulty] ?? run.difficulty} · {formatShortDate(run.date)}</span>
                  </span>
                  <span className="font-display font-semibold tabular-nums text-white">{run.score.toLocaleString('de-DE')}</span>
                </li>
              ))}
            </ol>
          ) : (
            <Empty icon={<Trophy size={28} />} title="Noch keine besten Runden" text="Sobald du gespielt hast, findest du hier deine höchsten Rundenergebnisse auf diesem Gerät." />
          )}
        </section>
      </div>
    </div>
  );
}

function Kpi({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-500"><span className="text-teal-200">{icon}</span>{label}</dt>
      <dd className="mt-1 font-display text-2xl font-semibold tabular-nums text-white">{value}</dd>
    </div>
  );
}
