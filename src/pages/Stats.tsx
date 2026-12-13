import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, Clock, Flame, Flag, Gamepad2, Globe2, GraduationCap, Target, Trophy } from 'lucide-react';
import { CONTINENTS, COUNTRIES, COUNTRY_BY_ISO } from '../data/countries';
import { FlagThumb } from '../components/FlagImage';
import { Empty, Progress, StatTile } from '../components/ui';
import { MODES } from '../lib/game';
import { useStore } from '../store/StoreContext';
import { useAccountXp, useProgressProfile } from '../context/AccountXpContext';

const pct = (n: number) => `${Math.round(n * 100)}%`;

export default function Stats() {
  const { settings } = useStore();
  const { profile, source, status } = useProgressProfile();
  const { refresh } = useAccountXp();
  const en = settings.lang === 'en';
  const tr = (de: string, enText: string) => (en ? enText : de);
  const { totals } = profile;

  const accuracy = totals.questions ? totals.correct / totals.questions : 0;
  const avgTime = totals.timeCount ? totals.timeSum / totals.timeCount : 0;

  const continents = useMemo(
    () =>
      CONTINENTS.map((c) => {
        const s = profile.perContinent[c.id];
        const total = s.correct + s.wrong;
        return { id: c.id, name: en ? c.en : c.de, total, correct: s.correct, rate: total ? s.correct / total : 0 };
      }),
    [profile.perContinent, en],
  );

  const trend = useMemo(
    () =>
      [...profile.history]
        .reverse()
        .slice(-30)
        .map((r, i) => {
          const total = r.correct + r.wrong;
          return {
            n: i + 1,
            date: new Date(r.date).toLocaleDateString(en ? 'en-GB' : 'de-DE', { day: '2-digit', month: '2-digit' }),
            accuracy: total ? Math.round((r.correct / total) * 100) : 0,
            score: r.score,
          };
        }),
    [profile.history, en],
  );

  const { known, learning } = useMemo(() => {
    const k: { iso: string; rate: number; seen: number }[] = [];
    const l: { iso: string; rate: number; seen: number }[] = [];
    COUNTRIES.filter((country) => settings.includeTerritories || !country.territory).forEach((country) => {
      const s = profile.perCountry[country.iso];
      const item = { iso: country.iso, rate: s?.seen ? s.correct / s.seen : 0, seen: s?.seen ?? 0 };
      if ((s?.correct ?? 0) > 0 && s?.lastResult !== 'w' && item.rate >= 0.7) k.push(item);
      else l.push(item);
    });
    k.sort((a, b) => b.seen - a.seen);
    l.sort((a, b) => a.rate - b.rate || b.seen - a.seen);
    return { known: k, learning: l };
  }, [profile.perCountry, settings.includeTerritories]);

  const name = (iso: string) => {
    const c = COUNTRY_BY_ISO[iso];
    return en ? c.en : c.de;
  };

  if (source === 'none') {
    const header = (
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{tr('Deine Entwicklung', 'Your progress')}</p>
        <h1 className="h-title">{tr('Statistik', 'Statistics')}</h1>
      </div>
    );
    if (status === 'loading') {
      return (
        <div className="space-y-6">
          {header}
          <p className="card text-sm text-slate-400" role="status">{tr('Dein Fortschritt wird geladen …', 'Loading your progress …')}</p>
        </div>
      );
    }
    if (status === 'error') {
      return (
        <div className="space-y-6">
          {header}
          <Empty
            icon={<BarChart3 size={48} />}
            title={tr('Fortschritt nicht verfügbar', 'Progress unavailable')}
            text={tr('Dein Fortschritt konnte gerade nicht vom Server geladen werden.', 'Your progress could not be loaded from the server.')}
            action={<button type="button" className="btn-primary" onClick={() => void refresh()}>{tr('Erneut versuchen', 'Try again')}</button>}
          />
        </div>
      );
    }
    return (
      <div className="space-y-6">
        {header}
        <Empty
          icon={<BarChart3 size={48} />}
          title={tr('Statistiken mit Konto', 'Statistics need an account')}
          text={tr('XP, Level, Erfolge und Statistiken werden nur für angemeldete Konten auf dem Server gespeichert. Als Gast kannst du alle Modi spielen.', 'XP, levels, achievements and statistics are stored on the server for signed-in accounts only. Guests can play every mode.')}
          action={<Link to="/auth" className="btn-primary">{tr('Anmelden', 'Sign in')}</Link>}
        />
      </div>
    );
  }

  if (totals.questions === 0 && profile.history.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{tr('Deine Entwicklung', 'Your progress')}</p>
          <h1 className="h-title">{tr('Statistik', 'Statistics')}</h1>
        </div>
        <Empty
          icon={<BarChart3 size={48} />}
          title={tr('Noch keine Daten', 'No data yet')}
          text={tr('Spiele deine erste Runde, dann erscheinen hier deine Statistiken.', 'Play your first round and your statistics will show up here.')}
          action={
            <Link to="/play" className="btn-primary">
              <Gamepad2 size={18} /> {tr('Jetzt spielen', 'Play now')}
            </Link>
          }
        />
      </div>
    );
  }

  const countryCount = COUNTRIES.filter((country) => settings.includeTerritories || !country.territory).length;
  const knownProgress = countryCount ? known.length / countryCount : 0;
  const playedCountries = COUNTRIES.filter(
    (country) => (settings.includeTerritories || !country.territory) && (profile.perCountry[country.iso]?.seen ?? 0) > 0,
  ).length;

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{tr('Deine Entwicklung', 'Your progress')}</p>
          <h1 className="h-title">{tr('Statistik', 'Statistics')}</h1>
          <p className="mt-2 text-sm text-slate-400">{tr('Deine persönlichen Ergebnisse und dein Fortschritt im Überblick.', 'A clear overview of your personal results and progress.')}</p>
        </div>
        <div className="chip border-white/[0.08] px-3 py-2">{profile.history.length} {tr('gespeicherte Runden', 'saved rounds')}</div>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatTile icon={<Target size={24} />} label={tr('Genauigkeit', 'Accuracy')} value={pct(accuracy)} sub={`${totals.correct} / ${totals.questions}`} />
        <StatTile
          icon={<Gamepad2 size={24} />}
          label={tr('Fragen', 'Questions')}
          value={totals.questions}
          sub={`${totals.correct} ${tr('richtig', 'correct')} · ${totals.wrong} ${tr('falsch', 'wrong')} · ${profile.history.length} ${tr('Runden', 'rounds')}`}
        />
        <StatTile icon={<Clock size={24} />} label={tr('Ø Antwortzeit', 'Avg. answer time')} value={totals.timeCount ? `${avgTime.toFixed(1)} s` : '–'} />
        <StatTile icon={<Flame size={24} />} label={tr('Beste Serie', 'Best streak')} value={totals.bestStreak} sub={`${tr('Tage in Folge', 'Day streak')}: ${profile.dayStreak}`} />
        <StatTile icon={<Trophy size={24} />} label={tr('Bester Score', 'Best score')} value={totals.bestScore.toLocaleString(en ? 'en-GB' : 'de-DE')} />
        <StatTile
          icon={<Globe2 size={24} />}
          label={tr('Bekannte Länder', 'Known countries')}
          value={`${known.length} / ${countryCount}`}
          sub={`${learning.length} ${tr('in Lernphase', 'learning')}`}
        />
        <StatTile icon={<Flag size={24} />} label={tr('Gespielte Länder', 'Countries played')} value={`${playedCountries} / ${countryCount}`} />
      </div>

      <section className="card space-y-4">
        <h2 className="font-display text-xl font-semibold text-white">{tr('Ergebnisse je Spielmodus', 'Results by game mode')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {MODES.map((mode) => {
            const stats = profile.perMode[mode.id];
            const modeAccuracy = stats && stats.questions ? stats.correct / stats.questions : 0;
            return (
              <article key={mode.id} className="card-interactive min-w-0 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                <h3 className="truncate font-display font-semibold text-white">{mode.title}</h3>
                {stats?.runs ? (
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    <div><dt className="text-slate-500">{tr('Runden', 'Rounds')}</dt><dd className="mt-0.5 text-slate-200">{stats.runs}</dd></div>
                    <div><dt className="text-slate-500">{tr('Fragen', 'Questions')}</dt><dd className="mt-0.5 text-slate-200">{stats.questions}</dd></div>
                    <div><dt className="text-slate-500">{tr('Genauigkeit', 'Accuracy')}</dt><dd className="mt-0.5 text-emerald-300">{pct(modeAccuracy)}</dd></div>
                    <div><dt className="text-slate-500">{tr('Bestscore', 'Best score')}</dt><dd className="mt-0.5 text-neon-cyan">{stats.bestScore.toLocaleString(en ? 'en-GB' : 'de-DE')}</dd></div>
                  </dl>
                ) : (
                  <p className="mt-3 text-xs text-slate-500">{tr('Noch nicht gespielt', 'Not played yet')}</p>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="card space-y-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">{tr('Weltwissen', 'World knowledge')}</p>
          <h2 className="mt-1 font-display text-xl font-semibold text-white">{tr('Kontinente', 'Continents')}</h2>
        </div>
        <div className="space-y-4">
          {continents.map((c) => (
            <div key={c.id}>
              <div className="mb-1 flex items-baseline justify-between text-sm">
                <span className="font-medium text-white">{c.name}</span>
                <span className="text-slate-400">{c.total ? `${pct(c.rate)} · ${c.correct}/${c.total}` : tr('Noch nicht gespielt', 'Not played yet')}</span>
              </div>
              <Progress value={c.rate} />
            </div>
          ))}
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-display text-xl font-semibold text-white">{tr('Verlauf (letzte 30 Runden)', 'Trend (last 30 rounds)')}</h2>
        {trend.length < 2 ? (
          <p className="py-8 text-center text-sm text-slate-400">{tr('Spiele mindestens zwei Runden, um deinen Verlauf zu sehen.', 'Play at least two rounds to see your trend.')}</p>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="accFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#8b5cf6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} />
                <XAxis dataKey="date" stroke="#64748b" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis domain={[0, 100]} unit="%" stroke="#64748b" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{ background: '#111a28', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12 }}
                  labelStyle={{ color: '#e2e8f0' }}
                  formatter={(value) => [`${value}%`, tr('Genauigkeit', 'Accuracy')]}
                />
                <Area type="monotone" dataKey="accuracy" stroke="#8bd3df" strokeWidth={2} fill="url(#accFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-white">{tr('Bekannte Länder', 'Known countries')}</h2>
            <span className="chip">{known.length}</span>
          </div>
          <Progress value={knownProgress} />
          {known.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">{tr('Noch keine sicher bekannten Länder – bleib dran!', 'No confidently known countries yet – keep going!')}</p>
          ) : (
            <ul className="grid max-h-96 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {known.map((c) => (
                <li key={c.iso} className="flex items-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm">
                  <FlagThumb iso={c.iso} />
                  <span className="min-w-0 flex-1 truncate text-white">{name(c.iso)}</span>
                  <span className="text-xs text-emerald-400">{pct(c.rate)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-white">{tr('Noch am Lernen', 'Still learning')}</h2>
            <span className="chip">{learning.length}</span>
          </div>
          {learning.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">{tr('Nichts zu üben – starke Leistung!', 'Nothing to practise – great job!')}</p>
          ) : (
            <>
              <ul className="grid max-h-96 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {learning.map((c) => (
                  <li key={c.iso} className="flex items-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm">
                    <FlagThumb iso={c.iso} />
                    <span className="min-w-0 flex-1 truncate text-white">{name(c.iso)}</span>
                    <span className="text-xs text-amber-400">{pct(c.rate)}</span>
                  </li>
                ))}
              </ul>
              <Link to="/learn" className="btn-ghost w-full">
                <GraduationCap size={18} /> {tr('Jetzt üben', 'Practise now')}
              </Link>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
