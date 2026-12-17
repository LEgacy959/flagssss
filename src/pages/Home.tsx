import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Award,
  CalendarDays,
  Check,
  ChevronRight,
  Flame,
  Globe2,
  Medal,
  Play,
  Sparkles,
  Target,
  Trophy,
  Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { COUNTRIES, COUNTRY_BY_ISO } from '../data/countries';
import { GameConfig, MODES } from '../lib/game';
import { levelInfo, rankFor } from '../lib/progress';
import { utcDayKey } from '../lib/storage';
import { nextHeroFlags } from '../lib/heroFlags';
import { features } from '../lib/features';
import { useAuth } from '../context/AuthContext';
import { useAccountXp, useProgressProfile } from '../context/AccountXpContext';
import { accountProgress, accountXpLabel } from '../lib/accountXp';
import { useStore } from '../store/StoreContext';
import { BrandLogo } from '../components/BrandLogo';
import { FlagThumb } from '../components/FlagImage';
import { Empty, Progress, StatTile } from '../components/ui';

const featuredModes = ['world', 'continent', 'time', 'endless'] as const;

const modeAccents: Record<string, string> = {
  world: 'from-indigo-300/[0.09] to-transparent',
  continent: 'from-sky-300/[0.07] to-transparent',
  time: 'from-amber-200/[0.06] to-transparent',
  endless: 'from-rose-200/[0.06] to-transparent',
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'short' }).format(new Date(value));
}

export default function Home() {
  // A new set of three different flags on every visit of the home page (mount) and on every reload.
  const [heroFlags] = useState(nextHeroFlags);
  const { settings } = useStore();
  const { user } = useAuth();
  const accountXp = useAccountXp();
  const regularAccount = !!user && !user.is_anonymous;
  const accountXpProgress = regularAccount && accountXp.status === 'ready' && accountXp.totalXp !== null ? accountProgress(accountXp.totalXp) : null;
  const { profile } = useProgressProfile();
  const level = levelInfo(profile.xp);
  const rank = rankFor(level.level);
  const accuracy = profile.totals.questions ? profile.totals.correct / profile.totals.questions : 0;
  const knownCountries = Object.entries(profile.perCountry)
    .filter(([, stats]) => stats.correct > 0)
    .map(([iso]) => COUNTRY_BY_ISO[iso])
    .filter((country) => country && (settings.includeTerritories || !country.territory))
    .sort((a, b) => (profile.perCountry[b.iso]?.correct ?? 0) - (profile.perCountry[a.iso]?.correct ?? 0));
  const countryCount = COUNTRIES.filter((country) => settings.includeTerritories || !country.territory).length;
  const recentRuns = profile.history.slice(0, 4);
  const playedToday = profile.history.some((run) => run.mode === 'daily' && run.daily === utcDayKey());
  const personalBestRuns = Array.from(
    profile.history.reduce((bestByMode, run) => {
      const key = `${run.modeLabel}:${run.difficulty}`;
      const best = bestByMode.get(key);
      if (!best || run.score > best.score) bestByMode.set(key, run);
      return bestByMode;
    }, new Map<string, (typeof profile.history)[number]>()),
  )
    .map(([, run]) => run)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  return (
    <div className="space-y-8">
      <motion.section
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45 }}
        className="relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-ink-800/75 px-6 py-9 shadow-2xl shadow-black/25 sm:px-10 sm:py-12 lg:px-12 lg:py-14"
      >
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_78%_10%,rgba(129,140,248,0.13),transparent_42%),radial-gradient(ellipse_at_0%_100%,rgba(56,111,130,0.08),transparent_42%)]" />
        <div className="absolute -right-10 top-4 -z-10 hidden rotate-6 gap-3 opacity-25 lg:flex" aria-hidden="true">
          {heroFlags.map((iso, i) => (
          <div key={iso} className={`animate-float rounded-xl border border-white/10 bg-black/20 p-2 ${i === 1 ? 'mt-16' : ''} ${i === 0 ? '-rotate-6' : i === 2 ? 'rotate-6' : ''}`}>
              <FlagThumb iso={iso} className="h-20" />
            </div>
          ))}
        </div>
        <BrandLogo variant="shield" className="pointer-events-none absolute right-12 top-1/2 hidden h-72 -translate-y-1/2 xl:block" />

        <div className="max-w-2xl">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-indigo-200/15 bg-indigo-200/[0.06] px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-indigo-100">
            <Sparkles size={14} /> Know the world. Guess the flag.
          </div>
          <h1 className="font-display text-4xl font-semibold leading-[1.08] tracking-tight text-white sm:text-6xl">
            Hallo, {profile.name}
            <br />
            <span className="text-gradient">Wie gut kennst du die Welt?</span>
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
            Erkenne Flaggen, entdecke Länder und baue dir Runde für Runde deinen eigenen Atlas auf.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link to="/play" className="btn-primary min-h-12 px-6">
              <Play size={18} fill="currentColor" /> Jetzt spielen <ArrowRight size={17} />
            </Link>
            <Link to="/learn" className="btn-ghost">
              <Globe2 size={17} /> Länder entdecken
            </Link>
          </div>
          <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-400">
            <span className="inline-flex items-center gap-2"><Zap size={15} className="text-amber-300" /> {features.accountXp ? accountXpLabel(accountXp, regularAccount) : `${profile.xp.toLocaleString('de-DE')} XP gesammelt`}</span>
            <span className="inline-flex items-center gap-2"><Flame size={15} className="text-orange-300" /> {profile.dayStreak} Tage in Folge</span>
          </div>
        </div>
      </motion.section>

      <section aria-labelledby="daily-title">
        <Link
          to="/game"
          state={{
            config: {
              mode: 'daily',
              difficulty: settings.difficulty,
              includeTerritories: settings.includeTerritories,
              daily: utcDayKey(),
            },
          }}
          className="group relative flex flex-col gap-5 overflow-hidden rounded-2xl border border-indigo-200/15 bg-ink-800/85 p-5 shadow-lg shadow-black/15 transition hover:border-indigo-200/30 hover:bg-ink-700/80 sm:flex-row sm:items-center sm:justify-between sm:p-6"
        >
          <div className="absolute -right-10 -top-16 h-48 w-48 rounded-full bg-indigo-200/[0.06] blur-3xl" />
          <div className="relative flex items-center gap-4">
            <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-indigo-100/10 bg-indigo-200/[0.07] text-indigo-100">
              <CalendarDays size={26} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="daily-title" className="font-display text-xl font-bold text-white">Daily Challenge</h2>
                <span className="chip border-white/10 text-sky-100">Jeden Tag neu</span>
                {playedToday && <span className="inline-flex items-center gap-1 text-xs text-emerald-300"><Check size={14} /> Heute gespielt</span>}
              </div>
              <p className="mt-1 text-sm text-slate-400">10 Flaggen. Eine tägliche Herausforderung für deinen persönlichen Fortschritt.</p>
            </div>
          </div>
          <span className="relative inline-flex items-center gap-2 self-start rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition group-hover:bg-white/15 sm:self-auto">
            {playedToday ? 'Nochmal spielen' : 'Challenge starten'} <ChevronRight size={17} />
          </span>
        </Link>
      </section>

      <section aria-labelledby="stats-title">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-neon-cyan">Dein Fortschritt</p>
            <h2 id="stats-title" className="mt-1 font-display text-2xl font-bold text-white">Dein Weg zum Flaggenprofi</h2>
          </div>
          <Link to="/stats" className="hidden items-center gap-1 text-sm text-slate-400 transition hover:text-white sm:inline-flex">
            Alle Statistiken <ArrowRight size={15} />
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {!features.accountXp ? (
            <StatTile icon={<Award size={22} />} label={`Level ${level.level} · ${rank.name}`} value={`${level.current} / ${level.need} XP`} sub="bis zum nächsten Level" />
          ) : accountXpProgress ? (
            <StatTile
              icon={<Award size={22} />}
              label="XP & Level"
              value={
                <>
                  Level {accountXpProgress.level}{' '}
                  <span className="text-base font-medium" style={{ color: accountXpProgress.rank.color }}>{accountXpProgress.rank.name}</span>
                  <Progress value={accountXpProgress.pct} className="mt-2" />
                </>
              }
              sub={`Noch ${accountXpProgress.remaining.toLocaleString('de-DE')} XP bis Level ${accountXpProgress.level + 1}`}
            />
          ) : (
            <StatTile icon={<Award size={22} />} label="XP & Level" value="Nicht verfügbar" sub={regularAccount ? accountXpLabel(accountXp, true) : 'Für Konto-XP anmelden'} />
          )}
          <StatTile icon={<Target size={22} />} label="Trefferquote" value={`${Math.round(accuracy * 100)}%`} sub={`${profile.totals.correct} richtige Antworten`} />
          <StatTile icon={<Globe2 size={22} />} label="Entdeckte Länder" value={`${knownCountries.length} / ${countryCount}`} sub="mit mindestens einem Treffer" />
          <StatTile icon={<Flame size={22} />} label="Beste Serie" value={profile.totals.bestStreak} sub={`Tages-Serie: ${profile.dayStreak}`} />
        </div>
        <div className="card mt-3 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-white/5 text-neon-cyan"><Globe2 size={19} /></div>
            <div>
              <div className="text-sm font-semibold text-white">Dein persönlicher Atlas</div>
              <div className="text-xs text-slate-400">{knownCountries.length ? `${knownCountries.length} Länder bereits richtig erkannt` : 'Deine ersten Länder warten auf dich'}</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex -space-x-2">
              {knownCountries.slice(0, 6).map((country) => <FlagThumb key={country.iso} iso={country.iso} className="h-7 rounded-sm border-2 border-ink-800" />)}
              {!knownCountries.length && ['de', 'jp', 'br'].map((iso) => <FlagThumb key={iso} iso={iso} className="h-7 rounded-sm border-2 border-ink-800 opacity-60" />)}
            </div>
            <Progress value={knownCountries.length / countryCount} className="w-24" color="from-neon-cyan to-neon-blue" />
          </div>
        </div>
      </section>

      <section aria-labelledby="modes-title">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-neon-violet">Finde deinen Modus</p>
            <h2 id="modes-title" className="mt-1 font-display text-2xl font-bold text-white">Wie willst du spielen?</h2>
          </div>
          <Link to="/play" className="inline-flex items-center gap-1 text-sm text-slate-400 transition hover:text-white">
            Alle Modi <ArrowRight size={15} />
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {featuredModes.map((id, index) => {
            const mode = MODES.find((item) => item.id === id);
            if (!mode) return null;
            const startDirectly = mode.id === 'world' || mode.id === 'endless';
            const config: GameConfig = {
              mode: mode.id,
              difficulty: settings.difficulty,
              includeTerritories: settings.includeTerritories,
            };
            return (
              <motion.div key={mode.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.06 }}>
                <Link
                  to={startDirectly ? '/game' : '/play'}
                  state={startDirectly ? { config } : undefined}
                  className={`group flex h-full flex-col rounded-2xl border border-white/10 bg-gradient-to-br ${modeAccents[mode.id]} p-5 transition hover:-translate-y-1 hover:border-white/20`}
                >
                  <div className="mb-5 flex items-center justify-between">
                    <div className="grid h-11 w-11 place-items-center rounded-xl border border-white/[0.08] bg-ink-950/40 text-sky-100">
                      <ModeCardIcon mode={mode.id} />
                    </div>
                    <span className="flex items-center gap-2">
                      {mode.id === 'world' && <span className="rounded-full border border-indigo-100/10 bg-indigo-100/[0.06] px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-indigo-100">Beliebt</span>}
                      <ArrowRight size={17} className="text-slate-500 transition group-hover:translate-x-1 group-hover:text-white" />
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-white">{mode.title}</h3>
                  <p className="mt-1 flex-1 text-sm leading-relaxed text-slate-400">{mode.desc}</p>
                </Link>
              </motion.div>
            );
          })}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="results-title">
          <div className="mb-4 flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-neon-cyan">Deine letzten Runden</p>
              <h2 id="results-title" className="mt-1 font-display text-2xl font-bold text-white">Zuletzt gespielt</h2>
            </div>
            <Link to="/stats" className="inline-flex items-center gap-1 text-sm text-slate-400 transition hover:text-white">Statistik <ArrowRight size={15} /></Link>
          </div>
          {recentRuns.length ? (
            <div className="space-y-2">
              {recentRuns.map((run) => (
                <div key={run.id} className="card flex items-center justify-between gap-4 !p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/5 text-slate-300"><Play size={17} /></div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-white">{run.modeLabel}</div>
                      <div className="text-xs text-slate-500">{formatDate(run.date)} · {run.correct} richtig · {run.wrong} falsch</div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-display text-lg font-bold text-neon-cyan">{run.score.toLocaleString('de-DE')}</div>
                    <div className="text-[11px] text-slate-500">Punkte</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty icon={<Play size={28} />} title="Noch keine Ergebnisse" text="Starte deine erste Runde und deine persönlichen Ergebnisse erscheinen hier." action={<Link to="/play" className="btn-primary mt-2"><Play size={16} /> Erste Runde starten</Link>} />
          )}
        </section>

        <section aria-labelledby="leaderboard-title">
          <div className="mb-4 flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-300">Auf diesem Gerät</p>
              <h2 id="leaderboard-title" className="mt-1 font-display text-2xl font-bold text-white">Deine besten Runden</h2>
            </div>
            <Link to="/ranking" className="inline-flex items-center gap-1 text-sm text-slate-400 transition hover:text-white">Rangliste <ArrowRight size={15} /></Link>
          </div>
          {personalBestRuns.length ? (
            <div className="card !p-3">
              <div className="mb-2 flex items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <span>Runde · {profile.name}</span><span>Bestwert</span>
              </div>
              <div className="space-y-1">
                {personalBestRuns.map((run, index) => (
                  <div key={`${run.id}-best`} className="flex items-center justify-between gap-3 rounded-xl px-2 py-3 transition hover:bg-white/5">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${index === 0 ? 'bg-amber-300/15 text-amber-300' : 'bg-white/5 text-slate-400'}`}>
                        {index === 0 ? <Trophy size={16} /> : <Medal size={16} />}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-white">{run.modeLabel}</div>
                        <div className="text-xs capitalize text-slate-500">{run.difficulty} · {formatDate(run.date)}</div>
                      </div>
                    </div>
                    <div className="shrink-0 font-display font-bold text-white">{run.score.toLocaleString('de-DE')}</div>
                  </div>
                ))}
              </div>
              <p className="mt-2 border-t border-white/5 px-2 pt-3 text-xs text-slate-500">Deine persönlichen Bestwerte auf diesem Gerät. Sie fließen nicht in die Cloud-Rangliste ein.</p>
            </div>
          ) : (
            <Empty icon={<Trophy size={28} />} title="Noch keine besten Runden" text="Sobald du gespielt hast, findest du hier deine höchsten Rundenergebnisse auf diesem Gerät." action={<Link to="/play" className="btn-ghost mt-2">Jetzt loslegen <ArrowRight size={16} /></Link>} />
          )}
        </section>
      </div>
    </div>
  );
}

function ModeCardIcon({ mode }: { mode: string }) {
  switch (mode) {
    case 'continent':
      return <Globe2 size={21} />;
    case 'time':
      return <Zap size={21} />;
    case 'endless':
      return <Flame size={21} />;
    default:
      return <Target size={21} />;
  }
}
