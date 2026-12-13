import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarCheck, Dumbbell, Flag } from 'lucide-react';
import { ModeIcon } from '../components/ModeIcon';
import { CONTINENTS, Continent } from '../data/countries';
import { DIFFICULTIES, GameConfig, MODES, ModeId, shuffle } from '../lib/game';
import { Difficulty, utcDayKey } from '../lib/storage';
import { useStore } from '../store/StoreContext';
import { useProgressProfile } from '../context/AccountXpContext';

export default function Play() {
  const navigate = useNavigate();
  const { settings, updateSettings } = useStore();
  const { profile } = useProgressProfile();
  const [difficulty, setDifficulty] = useState<Difficulty>(settings.difficulty);
  const [territories, setTerritories] = useState(settings.includeTerritories);

  const today = utcDayKey();
  const mistakes = profile.mistakes;
  const dailyBest = profile.history
    .filter((r) => r.daily === today)
    .reduce((best, run) => Math.max(best, run.score), 0);

  const start = (partial: Partial<GameConfig> & { mode: ModeId }) => {
    const config: GameConfig = { difficulty, includeTerritories: territories, ...partial };
    if (config.mode === 'daily') {
      config.daily = today;
    }
    navigate('/game', { state: { config } });
  };

  const startTraining = () => {
    if (!mistakes.length) return;
    start({ mode: 'world', fixedIsos: shuffle(mistakes).slice(0, 20) });
  };

  const pickDifficulty = (d: Difficulty) => {
    setDifficulty(d);
    updateSettings({ difficulty: d });
  };

  const toggleTerritories = () => {
    setTerritories(!territories);
    updateSettings({ includeTerritories: !territories });
  };

  const renderExtra = (id: ModeId) => {
    if (id === 'continent') {
      return (
        <div className="mt-4 grid grid-cols-2 gap-2">
          {CONTINENTS.map((c) => (
            <button key={c.id} type="button" className="btn-ghost !px-3 !py-2 text-sm" onClick={() => start({ mode: 'continent', continent: c.id as Continent })}>
              {c.de}
            </button>
          ))}
        </div>
      );
    }
    if (id === 'time') {
      return (
        <div className="mt-4 grid grid-cols-2 gap-2">
          {([60, 120] as const).map((s) => (
            <button key={s} type="button" className="btn-ghost !px-3 !py-2 text-sm" onClick={() => start({ mode: 'time', duration: s })}>
              {s} Sekunden
            </button>
          ))}
        </div>
      );
    }
    if (id === 'daily') {
      return (
        <button type="button" className="btn-primary mt-4 w-full" onClick={() => start({ mode: 'daily' })}>
          <CalendarCheck size={18} /> {dailyBest ? `Heute spielen · Bestwert ${dailyBest.toLocaleString('de-DE')}` : 'Heute spielen'}
        </button>
      );
    }
    return (
      <button type="button" className="btn-primary mt-4 w-full" onClick={() => start({ mode: id })}>
        Starten
      </button>
    );
  };

  return (
    <div className="space-y-8">
      <header className="max-w-3xl">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Dein nächstes Spiel</p>
        <h1 className="h-title">
          Spiel <span className="text-gradient">starten</span>
        </h1>
        <p className="mt-2 leading-relaxed text-slate-400">Stelle deine Runde zusammen oder spring direkt in einen Modus. Schwierigkeit und Gebiete kannst du jederzeit anpassen.</p>
      </header>

      <section className="card space-y-5 border-white/10">
        <div>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-white">Schwierigkeit</h2>
            <span className="text-xs text-slate-500">Gilt für neue Runden</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="radiogroup" aria-label="Schwierigkeit">
            {DIFFICULTIES.map((d) => {
              const active = d.id === difficulty;
              return (
                <button
                  key={d.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => pickDifficulty(d.id)}
                  className={`rounded-xl border p-3 text-left transition ${
                    active ? 'border-indigo-200/30 bg-indigo-200/[0.08] shadow-inner shadow-indigo-200/[0.03]' : 'border-white/[0.08] bg-white/[0.025] hover:border-white/15 hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold text-white">
                    {d.label}
                    <span className="chip">×{d.mult}</span>
                  </div>
                  <div className="mt-1 text-xs text-slate-400">{d.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
          <span className="flex items-center gap-3">
            <Flag size={20} className="shrink-0 text-sky-200" />
            <span>
              <span className="block font-semibold text-white">Gebiete einbeziehen</span>
              <span className="block text-xs text-slate-400">Auch Territorien ohne volle Souveränität (nicht in der Daily Challenge).</span>
            </span>
          </span>
          <input type="checkbox" role="switch" className="h-5 w-5 accent-violet-500" checked={territories} onChange={toggleTerritories} />
        </label>
      </section>

      <section aria-label="Spielmodi" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {MODES.map((m, index) => (
          <article key={m.id} className={`card card-interactive group flex min-h-60 flex-col ${m.id === 'daily' ? 'border-indigo-200/15 bg-indigo-200/[0.025]' : ''}`}>
            <div className="mb-4 flex items-center justify-between">
              <div className="grid h-12 w-12 place-items-center rounded-xl border border-white/[0.08] bg-white/[0.035] text-sky-100">
              <ModeIcon name={m.icon} size={24} />
              </div>
              <span className="text-xs font-medium tabular-nums text-slate-600">{String(index + 1).padStart(2, '0')}</span>
            </div>
            <h3 className="font-display text-lg font-semibold text-white">{m.title}</h3>
            <p className="mt-1 flex-1 text-sm leading-relaxed text-slate-400">{m.desc}</p>
            {renderExtra(m.id)}
          </article>
        ))}
      </section>

      <section className="card flex flex-wrap items-center justify-between gap-4 border-white/[0.07]">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.04] text-sky-100">
            <Dumbbell size={20} />
          </span>
          <div>
            <h2 className="font-display text-lg font-semibold text-white">Fehler-Training</h2>
            <p className="text-sm text-slate-400">
              {mistakes.length ? `${mistakes.length} Flaggen, die du zuletzt falsch hattest – bis zu 20 pro Runde.` : 'Noch keine Fehler gespeichert.'}
            </p>
          </div>
        </div>
        <button type="button" className="btn-primary" disabled={!mistakes.length} onClick={startTraining}>
          Trainieren
        </button>
      </section>
    </div>
  );
}
