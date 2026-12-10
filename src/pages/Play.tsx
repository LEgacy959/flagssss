import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarCheck, Dumbbell, Flag } from 'lucide-react';
import { ModeIcon } from '../components/ModeIcon';
import { CONTINENTS, Continent } from '../data/countries';
import { DIFFICULTIES, GameConfig, MODES, ModeId, shuffle } from '../lib/game';
import { Difficulty, utcDayKey } from '../lib/storage';
import { useStore } from '../store/StoreContext';

export default function Play() {
  const navigate = useNavigate();
  const { store, settings, updateSettings } = useStore();
  const [difficulty, setDifficulty] = useState<Difficulty>(settings.difficulty);
  const [territories, setTerritories] = useState(settings.includeTerritories);

  const today = utcDayKey();
  const mistakes = store.profile.mistakes;
  const dailyBest = store.profile.history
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
      <header>
        <h1 className="h-title">
          Spiel <span className="text-gradient">starten</span>
        </h1>
        <p className="mt-2 text-slate-400">Wähle Schwierigkeit, Einstellungen und einen Modus.</p>
      </header>

      <section className="card space-y-5">
        <div>
          <h2 className="mb-3 font-display text-lg font-semibold text-white">Schwierigkeit</h2>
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
                    active ? 'border-neon-violet bg-neon-violet/20' : 'border-white/10 bg-white/5 hover:bg-white/10'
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

        <label className="flex cursor-pointer items-center justify-between gap-4">
          <span className="flex items-center gap-3">
            <Flag size={20} className="text-neon-cyan" />
            <span>
              <span className="block font-semibold text-white">Gebiete einbeziehen</span>
              <span className="block text-xs text-slate-400">Auch Territorien ohne volle Souveränität (nicht in der Daily Challenge).</span>
            </span>
          </span>
          <input type="checkbox" role="switch" className="h-5 w-5 accent-violet-500" checked={territories} onChange={toggleTerritories} />
        </label>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {MODES.map((m) => (
          <article key={m.id} className="card flex flex-col">
            <div className="mb-3 grid h-12 w-12 place-items-center rounded-xl bg-gradient-to-br from-neon-violet/30 to-neon-cyan/20 text-neon-cyan">
              <ModeIcon name={m.icon} size={24} />
            </div>
            <h3 className="font-display text-lg font-semibold text-white">{m.title}</h3>
            <p className="mt-1 flex-1 text-sm text-slate-400">{m.desc}</p>
            {renderExtra(m.id)}
          </article>
        ))}
      </section>

      <section className="card flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Dumbbell size={22} className="text-neon-cyan" />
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
