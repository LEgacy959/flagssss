import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cloud, Crown, Medal, Trophy } from 'lucide-react';
import { CONTINENTS, Continent } from '../data/countries';
import { RunRecord, utcDayKey } from '../lib/storage';
import { Empty } from '../components/ui';
import { useStore } from '../store/StoreContext';
import { OnlineLeaderboard } from '../components/OnlineLeaderboard';

type Tab = 'daily' | 'weekly' | 'all' | 'continent';
type Source = 'local' | 'online';

const TABS: { id: Tab; label: string }[] = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Woche' },
  { id: 'all', label: 'Gesamt' },
  { id: 'continent', label: 'Kontinent' },
];

interface Row {
  player: string;
  best: number;
  total: number;
  runs: number;
  accuracy: number;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function aggregate(records: RunRecord[]): Row[] {
  const map = new Map<string, { best: number; total: number; runs: number; correct: number; wrong: number }>();
  for (const r of records) {
    const e = map.get(r.player) ?? { best: 0, total: 0, runs: 0, correct: 0, wrong: 0 };
    e.best = Math.max(e.best, r.score);
    e.total += r.score;
    e.runs++;
    e.correct += r.correct;
    e.wrong += r.wrong;
    map.set(r.player, e);
  }
  return [...map.entries()]
    .map(([player, e]) => ({
      player,
      best: e.best,
      total: e.total,
      runs: e.runs,
      accuracy: e.correct + e.wrong ? e.correct / (e.correct + e.wrong) : 0,
    }))
    .sort((a, b) => b.best - a.best || b.total - a.total);
}

export default function Ranking() {
  const { store } = useStore();
  const { profile } = store;
  const [tab, setTab] = useState<Tab>('all');
  const [source, setSource] = useState<Source>('local');
  const [continent, setContinent] = useState<Continent>('EU');

  const rows = useMemo(() => {
    const now = Date.now();
    const today = utcDayKey();
    const filtered = profile.history.filter((r) => {
      const d = new Date(r.date);
      if (Number.isNaN(d.getTime())) return false;
      if (tab === 'daily') return r.mode === 'daily' && (r.daily ?? r.date.slice(0, 10)) === today;
      if (tab === 'weekly') return d.getTime() <= now && now - d.getTime() <= WEEK_MS;
      if (tab === 'continent') return r.continent === continent;
      return true;
    });
    return aggregate(filtered);
  }, [profile.history, tab, continent]);

  return (
    <div className="space-y-6">
      <div className="flex w-fit gap-1 rounded-xl border border-white/[0.07] bg-ink-900/70 p-1" role="tablist" aria-label="Ranglistenquelle">
        <button role="tab" aria-selected={source === 'local'} onClick={() => setSource('local')} className={`min-h-10 rounded-lg px-4 text-sm font-medium transition ${source === 'local' ? 'bg-white/[0.09] text-white' : 'text-slate-400 hover:text-white'}`}>Lokal</button>
        <button role="tab" aria-selected={source === 'online'} onClick={() => setSource('online')} className={`flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium transition ${source === 'online' ? 'bg-white/[0.09] text-white' : 'text-slate-400 hover:text-white'}`}><Cloud size={15} /> Online</button>
      </div>
      {source === 'online' ? <OnlineLeaderboard /> : (
      <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Deine Ergebnisse</p>
        <h1 className="h-title">Bestenliste</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">
          Nur lokal: Es werden ausschließlich Runden aus dem Verlauf dieses Geräts gezählt (die letzten {profile.history.length} gespeicherten, maximal 300).
        </p>
      </header>

      <div className="flex flex-wrap gap-1 rounded-2xl border border-white/[0.07] bg-ink-900/70 p-1.5" role="tablist" aria-label="Ranglistenzeitraum">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`min-h-10 rounded-xl px-4 py-2 text-sm font-medium transition ${
              tab === t.id ? 'bg-white/[0.09] text-white shadow-sm' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'continent' && (
        <div className="flex flex-wrap gap-2" aria-label="Kontinent auswählen">
          {CONTINENTS.map((c) => (
            <button key={c.id} onClick={() => setContinent(c.id)} aria-pressed={continent === c.id} className={`chip min-h-10 px-4 transition ${continent === c.id ? 'border-sky-200/20 bg-sky-100/[0.07] text-white' : 'hover:bg-white/[0.07]'}`}>
              {c.de}
            </button>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <Empty
          icon={<Trophy size={40} />}
          title="Noch keine Einträge"
          text="Spiele eine Runde, damit dein Ergebnis hier erscheint. Es werden keine erfundenen Spieler angezeigt."
          action={
            <Link to="/play" className="btn btn-primary">
              Jetzt spielen
            </Link>
          }
        />
      ) : (
        <ol className="space-y-2" aria-label="Lokale Rangliste">
          {rows.map((r, i) => {
            const me = r.player === profile.name;
            return (
              <li key={r.player} className={`card card-interactive flex items-center gap-3 sm:gap-4 ${me ? 'border-sky-200/20 bg-sky-100/[0.025]' : ''}`}>
                <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/[0.06] font-display font-bold ${
                  i === 0 ? 'bg-amber-100/[0.06] text-amber-100' : 'bg-white/[0.03] text-slate-300'
                }`}>
                  {i === 0 ? <Crown size={20} className="text-amber-300" /> : i < 3 ? <Medal size={20} className="text-slate-300" /> : i + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-white">
                    {r.player} {me && <span className="text-xs text-sky-200">(Du)</span>}
                  </div>
                  <div className="text-xs text-slate-400">
                    {r.runs} {r.runs === 1 ? 'Runde' : 'Runden'} · {Math.round(r.accuracy * 100)} % richtig · Σ {r.total.toLocaleString('de-DE')}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-display text-xl font-bold text-white">{r.best.toLocaleString('de-DE')}</div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Bestwert</div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      </div>
      )}
    </div>
  );
}
