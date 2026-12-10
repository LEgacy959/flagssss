import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Crown, Search, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CONTINENTS } from '../data/countries';
import { useAuth } from '../context/AuthContext';
import { getLeaderboardPage, getMyLeaderboardRank, LeaderboardRow, LeaderboardScope, PlayerRank } from '../services/leaderboardService';
import { Avatar } from './Avatar';
import { Empty } from './ui';
import { authErrorMessage } from '../lib/authErrors';

const MODES = [
  ['world', 'World'],
  ['continent', 'Kontinent'],
  ['endless', 'Endless'],
  ['time', 'Time Attack'],
  ['survival', 'Survival'],
  ['choice', 'Multiple Choice'],
  ['hardcore', 'Hardcore'],
  ['daily', 'Daily Challenge · Gesamt'],
] as const;
const PAGE_SIZE = 25;

interface SelectedScope {
  scope: LeaderboardScope;
  key: string;
}

function selectedScope(value: string): SelectedScope {
  const [scope, key = ''] = value.split(':');
  if (scope === 'overall' || scope === 'daily') return { scope, key: scope === 'daily' ? new Date().toISOString().slice(0, 10) : '' };
  if (scope === 'continent' && CONTINENTS.some((continent) => continent.id === key)) return { scope, key };
  if (scope === 'mode' && MODES.some(([mode]) => mode === key)) return { scope, key };
  return { scope: 'overall', key: '' };
}

export function OnlineLeaderboard() {
  const { enabled, user } = useAuth();
  const [scopeValue, setScopeValue] = useState('overall');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [myRank, setMyRank] = useState<PlayerRank | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scope = useMemo(() => selectedScope(scopeValue), [scopeValue]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setRows([]);
    setMyRank(null);
    Promise.all([
      getLeaderboardPage(scope.scope, scope.key, search, PAGE_SIZE, page * PAGE_SIZE),
      user ? getMyLeaderboardRank(scope.scope, scope.key) : Promise.resolve(null),
    ])
      .then(([leaderboard, rank]) => {
        if (!active) return;
        setRows(leaderboard);
        setMyRank(rank);
      })
      .catch((requestError: unknown) => {
        if (active) setError(authErrorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, search, page, user]);

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(0);
    setSearch(searchInput.trim().slice(0, 20).toLowerCase().replace(/[^a-z0-9_]/g, ''));
  }

  if (!enabled) {
    return <Empty icon={<Trophy size={38} />} title="Online-Rangliste nicht eingerichtet" text="Richte Supabase ein, um echte globale Ergebnisse zu laden. Es werden keine Beispielspieler angezeigt." />;
  }

  const hasNext = rows.length === PAGE_SIZE && (search.length > 0 || page < 3);

  return (
    <section className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Echte verifizierte Cloud-Ergebnisse</p>
          <h2 className="mt-1 font-display text-2xl font-semibold text-white">Online-Rangliste</h2>
          <p className="mt-1 text-sm text-slate-400">Gesamtwertung nach gesammelten Punkten; Modi nach Bestscore. Daily wird nach UTC-Tagen gewertet.</p>
        </div>
        {myRank && (
          <div className="rounded-xl border border-sky-200/10 bg-sky-200/[0.045] px-4 py-3 text-sm text-sky-100">
            Deine Platzierung: <strong>#{myRank.rank}</strong>
          </div>
        )}
      </header>

      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <label className="space-y-2 text-xs font-medium text-slate-400">
          Rangliste
          <select
            value={scopeValue}
            onChange={(event) => {
              setScopeValue(event.target.value);
              setPage(0);
            }}
            className="input w-full"
          >
            <option value="overall">Gesamt · alle Modi</option>
            <option value={`daily:${new Date().toISOString().slice(0, 10)}`}>Daily Challenge · Heute</option>
            {MODES.map(([mode, label]) => <option key={mode} value={`mode:${mode}`}>{label}</option>)}
            {CONTINENTS.map((continent) => <option key={continent.id} value={`continent:${continent.id}`}>Kontinent · {continent.de}</option>)}
          </select>
        </label>
        <form onSubmit={applySearch} className="space-y-2">
          <label htmlFor="leaderboard-search" className="text-xs font-medium text-slate-400">Spieler suchen</label>
          <div className="flex gap-2">
            <input id="leaderboard-search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} maxLength={20} className="input min-w-0 flex-1" placeholder="Nutzername (Präfix)" />
            <button type="submit" className="btn btn-secondary min-h-11 px-4" aria-label="Spieler suchen"><Search size={17} /></button>
          </div>
        </form>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-300/15 bg-rose-300/[0.06] p-3 text-sm text-rose-200">{error}</div>}
      {loading ? (
        <div role="status" className="card p-10 text-center text-sm text-slate-400">Rangliste wird geladen …</div>
      ) : rows.length === 0 ? (
        <Empty icon={<Trophy size={38} />} title="Noch keine verifizierten Einträge" text="Sobald Spieler Online-Runden abschließen, erscheinen hier echte Ergebnisse." />
      ) : (
        <>
          <ol className="space-y-2" aria-label="Online-Rangliste">
            {rows.map((row) => {
              const isMe = row.user_id === user?.id;
              const mainScore = scope.scope === 'overall' ? row.total_points : row.best_score;
              return (
                <li key={row.user_id} className={`card card-interactive flex items-center gap-3 p-3 sm:gap-4 sm:p-4 ${isMe ? 'border-sky-200/20 bg-sky-100/[0.025]' : ''}`}>
                  <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/[0.06] font-display font-bold ${row.rank === 1 ? 'bg-amber-100/[0.06] text-amber-100' : 'bg-white/[0.03] text-slate-300'}`}>
                    {row.rank === 1 ? <Crown size={19} className="text-amber-300" /> : row.rank}
                  </div>
                  <Avatar username={row.username} avatarKey={row.avatar_key} size="sm" />
                  <div className="min-w-0 flex-1">
                    <Link to={`/players/${row.user_id}`} className="truncate font-semibold text-white hover:text-sky-100">
                      {row.username}{isMe && <span className="ml-1 text-xs text-sky-200">(Du)</span>}
                    </Link>
                    <p className="mt-0.5 text-xs text-slate-400">{row.games_played} Spiele · {Math.round(row.accuracy * 100)} % richtig · Bestscore {row.best_score.toLocaleString('de-DE')}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-display text-lg font-semibold tabular-nums text-white">{mainScore.toLocaleString('de-DE')}</p>
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">{scope.scope === 'overall' ? 'Punkte' : 'Bestscore'}</p>
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-slate-500">Seite {page + 1} · {search ? 'Spielersuche' : 'Top 100'}</p>
            <div className="flex gap-2">
              <button type="button" className="btn btn-secondary min-h-10 px-3" disabled={page === 0 || loading} onClick={() => setPage((value) => Math.max(0, value - 1))} aria-label="Vorherige Seite"><ChevronLeft size={17} /> Zurück</button>
              <button type="button" className="btn btn-secondary min-h-10 px-3" disabled={!hasNext || loading} onClick={() => setPage((value) => value + 1)} aria-label="Nächste Seite">Weiter <ChevronRight size={17} /></button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
