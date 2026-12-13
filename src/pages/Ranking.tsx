import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CloudOff, Crown, LogIn, Medal, RotateCcw, Trophy } from 'lucide-react';
import { CONTINENTS, Continent } from '../data/countries';
import { utcDayKey } from '../lib/storage';
import { supabaseConfigured } from '../lib/supabase';
import { Avatar } from '../components/Avatar';
import { Empty } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import {
  getLeaderboardPage,
  getMyLeaderboardRank,
  LEADERBOARD_PAGE_SIZE,
  LeaderboardRow,
  LeaderboardScope,
  PlayerRank,
  utcWeekKey,
} from '../services/leaderboardService';

type Tab = 'daily' | 'weekly' | 'all' | 'continent';

const TABS: { id: Tab; label: string }[] = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Woche' },
  { id: 'all', label: 'Gesamt' },
  { id: 'continent', label: 'Kontinent' },
];

const REQUEST_TIMEOUT_MS = 10_000;

function partition(tab: Tab, continent: Continent): { scope: LeaderboardScope; key: string } {
  if (tab === 'daily') return { scope: 'daily', key: utcDayKey() };
  if (tab === 'weekly') return { scope: 'weekly', key: utcWeekKey() };
  if (tab === 'continent') return { scope: 'continent', key: continent };
  return { scope: 'overall', key: '' };
}

/** Aborts the controller after the timeout; returns a cleanup that clears the timer. */
function withTimeout(controller: AbortController) {
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  return () => clearTimeout(timer);
}

type Status = 'loading' | 'ready' | 'error';

export default function Ranking() {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = useState<Tab>('all');
  const [continent, setContinent] = useState<Continent>('EU');
  const [reload, setReload] = useState(0);
  const [status, setStatus] = useState<Status>('loading');
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [myRank, setMyRank] = useState<PlayerRank | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const moreController = useRef<AbortController | null>(null);

  const regularUserId = user && !user.is_anonymous ? user.id : null;
  const { scope, key } = partition(tab, continent);
  // Identifies the visible request; responses for any other account or partition are ignored.
  const requestKey = `${regularUserId ?? ''}|${scope}|${key}|${reload}`;
  const currentKey = useRef(requestKey);
  currentKey.current = requestKey;

  useEffect(() => {
    moreController.current?.abort();
    setRows([]);
    setMyRank(null);
    setHasMore(false);
    setMoreError(false);
    setLoadingMore(false);
    if (!supabaseConfigured || authLoading || !regularUserId) return;
    setStatus('loading');
    const controller = new AbortController();
    const clear = withTimeout(controller);
    const requested = requestKey;
    Promise.all([
      getLeaderboardPage(regularUserId, scope, key, 0, controller.signal),
      getMyLeaderboardRank(regularUserId, scope, key, controller.signal),
    ])
      .then(([page, mine]) => {
        if (currentKey.current !== requested) return;
        setRows(page);
        setMyRank(mine);
        setHasMore(page.length === LEADERBOARD_PAGE_SIZE);
        setStatus('ready');
      })
      .catch(() => {
        if (currentKey.current === requested) setStatus('error');
      })
      .finally(clear);
    return () => {
      clear();
      controller.abort();
    };
    // requestKey covers regularUserId, scope, key and reload.
  }, [requestKey, authLoading]);

  useEffect(() => () => moreController.current?.abort(), []);

  const loadMore = () => {
    if (!regularUserId || loadingMore) return;
    const controller = new AbortController();
    moreController.current = controller;
    const clear = withTimeout(controller);
    const requested = requestKey;
    setLoadingMore(true);
    setMoreError(false);
    getLeaderboardPage(regularUserId, scope, key, rows.length, controller.signal)
      .then((page) => {
        if (currentKey.current !== requested) return;
        setRows((previous) => [...previous, ...page.filter((row) => !previous.some((item) => item.user_id === row.user_id))]);
        setHasMore(page.length === LEADERBOARD_PAGE_SIZE);
      })
      .catch(() => {
        if (currentKey.current === requested) setMoreError(true);
      })
      .finally(() => {
        clear();
        if (currentKey.current === requested) setLoadingMore(false);
      });
  };

  const byTotal = scope === 'overall' || scope === 'weekly';

  let content;
  if (!supabaseConfigured) {
    content = (
      <Empty
        icon={<CloudOff size={40} />}
        title="Rangliste nicht verfügbar"
        text="Die Rangliste wird ausschließlich vom Server geladen und ist ohne Online-Verbindung nicht verfügbar."
      />
    );
  } else if (authLoading || (regularUserId && status === 'loading')) {
    content = (
      <div className="space-y-2" role="status" aria-label="Rangliste wird geladen">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="card h-[72px] animate-pulse bg-white/[0.03]" />
        ))}
        <span className="sr-only">Rangliste wird geladen …</span>
      </div>
    );
  } else if (!regularUserId) {
    content = (
      <Empty
        icon={<LogIn size={40} />}
        title="Anmelden, um die Rangliste zu sehen"
        text="Die Rangliste zeigt nur serverseitig geprüfte Runden von Konten. Gäste spielen weiterhin lokal, erscheinen aber nicht in der Rangliste."
        action={<Link to="/auth" className="btn btn-primary">Anmelden</Link>}
      />
    );
  } else if (status === 'error') {
    content = (
      <div className="card flex flex-col items-center gap-3 py-10 text-center" role="alert">
        <AlertTriangle size={36} className="text-amber-300" />
        <div className="font-semibold text-white">Die Rangliste konnte nicht geladen werden.</div>
        <p className="max-w-md text-sm text-slate-400">Bitte prüfe deine Verbindung. Lokale Ergebnisse werden hier bewusst nicht angezeigt.</p>
        <button type="button" className="btn btn-ghost" onClick={() => setReload((value) => value + 1)}>
          <RotateCcw size={16} /> Erneut versuchen
        </button>
      </div>
    );
  } else if (rows.length === 0) {
    content = (
      <Empty
        icon={<Trophy size={40} />}
        title="Noch keine gewerteten Ergebnisse"
        text="In dieser Kategorie gibt es noch keine serverseitig geprüften Runden."
        action={<Link to="/play" className="btn btn-primary">Jetzt spielen</Link>}
      />
    );
  } else {
    content = (
      <>
        <ol className="space-y-2" aria-label="Cloud-Rangliste">
          {rows.map((row) => (
            <li key={row.user_id} className={`card card-interactive flex items-center gap-3 sm:gap-4 ${row.is_me ? 'border-sky-200/20 bg-sky-100/[0.025]' : ''}`}>
              <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/[0.06] font-display font-bold ${
                row.rank === 1 ? 'bg-amber-100/[0.06] text-amber-100' : 'bg-white/[0.03] text-slate-300'
              }`}>
                {row.rank === 1 ? <Crown size={20} className="text-amber-300" aria-label="Platz 1" /> : row.rank <= 3 ? <Medal size={20} className="text-slate-300" aria-label={`Platz ${row.rank}`} /> : row.rank}
              </div>
              <Avatar username={row.username} avatarKey={row.avatar_key} avatarPath={row.avatar_path} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold text-white">
                  {row.username} {row.is_me && <span className="text-xs text-sky-200">(Du)</span>}
                </div>
                <div className="text-xs text-slate-400">
                  {row.games_played} {row.games_played === 1 ? 'Runde' : 'Runden'} · {Math.round(row.accuracy * 100)} % richtig
                  {byTotal ? ` · Bestwert ${row.best_score.toLocaleString('de-DE')}` : ` · Σ ${row.total_points.toLocaleString('de-DE')}`}
                </div>
              </div>
              <div className="text-right">
                <div className="font-display text-xl font-bold text-white">{(byTotal ? row.total_points : row.best_score).toLocaleString('de-DE')}</div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">{byTotal ? 'Punkte' : 'Bestwert'}</div>
              </div>
            </li>
          ))}
        </ol>
        {(hasMore || moreError) && (
          <div className="flex flex-col items-center gap-2">
            {moreError && <p className="text-sm text-amber-200" role="alert">Weitere Einträge konnten nicht geladen werden.</p>}
            <button type="button" className="btn btn-ghost" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? 'Wird geladen …' : moreError ? 'Erneut versuchen' : 'Mehr laden'}
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Cloud-Rangliste</p>
        <h1 className="h-title">Bestenliste</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">
          Es zählen ausschließlich vom Server geprüfte Runden angemeldeter Konten. Lokale Ergebnisse und Gastrunden werden nicht berücksichtigt.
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

      {regularUserId && status === 'ready' && (
        <div className="card flex items-center justify-between gap-3 !py-3 text-sm" aria-live="polite">
          <span className="text-slate-400">Dein Platz in dieser Kategorie</span>
          <span className="font-display font-semibold text-white">
            {myRank ? `#${myRank.rank.toLocaleString('de-DE')} · ${(byTotal ? myRank.total_points : myRank.best_score).toLocaleString('de-DE')} ${byTotal ? 'Punkte' : 'Bestwert'}` : 'Noch nicht gewertet'}
          </span>
        </div>
      )}

      {content}
    </div>
  );
}
