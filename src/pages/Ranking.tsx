import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown, Medal, Trophy } from 'lucide-react';
import { CONTINENTS, Continent } from '../data/countries';
import { RunRecord } from '../lib/storage';
import { Empty } from '../components/ui';
import { useStore } from '../store/StoreContext';

type Tab = 'daily' | 'weekly' | 'all' | 'continent';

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
  const [continent, setContinent] = useState<Continent>('EU');

  const rows = useMemo(() => {
    const now = Date.now();
    const today = new Date().toDateString();
    const filtered = profile.history.filter((r) => {
      const d = new Date(r.date);
      if (Number.isNaN(d.getTime())) return false;
      // Daily Challenge ist wiederholbar: alle heutigen Versuche zählen, im Ranking gilt der beste
      if (tab === 'daily') return (r.mode === 'daily' || !!r.daily) && d.toDateString() === today;
      if (tab === 'weekly') return now - d.getTime() <= WEEK_MS;
      if (tab === 'continent') return r.continent === continent;
      return true;
    });
    return aggregate(filtered);
  }, [profile.history, tab, continent]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="h-title">Bestenliste</h1>
        <p className="mt-1 text-sm text-slate-400">
          Nur lokal: Es werden ausschließlich Runden aus dem Verlauf dieses Geräts gezählt (die letzten {profile.history.length} gespeicherten, maximal 300).
        </p>
      </header>

      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={tab === t.id ? 'btn btn-primary' : 'btn btn-ghost'}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'continent' && (
        <div className="flex flex-wrap gap-2">
          {CONTINENTS.map((c) => (
            <button key={c.id} onClick={() => setContinent(c.id)} aria-pressed={continent === c.id} className={`chip ${continent === c.id ? 'ring-1 ring-neon-cyan text-white' : ''}`}>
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
        <ol className="space-y-2">
          {rows.map((r, i) => {
            const me = r.player === profile.name;
            return (
              <li key={r.player} className={`card flex items-center gap-4 ${me ? 'ring-1 ring-neon-cyan/60' : ''}`}>
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/5 font-display font-bold text-white">
                  {i === 0 ? <Crown size={20} className="text-amber-300" /> : i < 3 ? <Medal size={20} className="text-slate-300" /> : i + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-white">
                    {r.player} {me && <span className="text-xs text-neon-cyan">(Du)</span>}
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
  );
}
