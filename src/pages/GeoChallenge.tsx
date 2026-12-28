import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Crown, Globe2, Medal, Swords, Target, Trophy } from 'lucide-react';
import { StatTile } from '../components/ui';
import { GeoGate, errorMessage, timedSignal } from '../components/geo/GeoGate';
import { GeoSettingsForm } from '../components/geo/GeoSettingsForm';
import { InvitationsPanel, RetryLine, dateFormat } from '../components/geo/InvitationsPanel';
import type { Load } from '../components/geo/InvitationsPanel';
import { activeProvider } from '../components/geo/googleMaps';
import { DEFAULT_GEO_SETTINGS, formatDistance, formatPoints, modeLabel, validateGeoSettings } from '../lib/geo/config';
import type { GeoSettings } from '../lib/geo/config';
import { GeoActionError, createGame, fetchMyStats, listMyGames } from '../services/geoService';
import type { GeoAccess, GeoGameListItem, GeoStats } from '../services/geoService';

export default function GeoChallenge() {
  return <GeoGate>{({ userId, access }) => <GeoHub key={userId} userId={userId} access={access} />}</GeoGate>;
}

function GeoHub({ userId, access }: { userId: string; access: GeoAccess }) {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<GeoSettings>(DEFAULT_GEO_SETTINGS);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [games, setGames] = useState<Load<GeoGameListItem[]>>({ status: 'loading' });
  const [stats, setStats] = useState<Load<GeoStats>>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  // One ID per create attempt, kept across retries with the same settings: if a response got lost, the retry gets
  // the game the server already created. New settings start a new attempt.
  const requestId = useRef<string | null>(null);
  const provider = activeProvider();

  useEffect(() => {
    let active = true;
    const { signal, done } = timedSignal();
    setGames({ status: 'loading' });
    setStats({ status: 'loading' });
    Promise.allSettled([listMyGames(userId, signal), fetchMyStats(userId, signal)]).then(([g, s]) => {
      done();
      if (!active) return;
      setGames(g.status === 'fulfilled' ? { status: 'ready', data: g.value } : { status: 'error', message: errorMessage(g.reason) });
      setStats(s.status === 'fulfilled' ? { status: 'ready', data: s.value } : { status: 'error', message: errorMessage(s.reason) });
    });
    return () => { active = false; done(); };
  }, [userId, reload]);

  const openGame = games.status === 'ready' ? games.data.find((g) => g.status === 'lobby' || g.status === 'running') : undefined;

  const create = async () => {
    const invalid = validateGeoSettings(settings);
    if (invalid) {
      setCreateError(invalid);
      return;
    }
    setCreating(true);
    setCreateError(null);
    const { signal, done } = timedSignal();
    try {
      requestId.current ??= crypto.randomUUID();
      const id = await createGame(userId, provider, settings, requestId.current, signal);
      requestId.current = null;
      navigate(`/geo/game/${id}`);
    } catch (error) {
      setCreateError(errorMessage(error));
      // Another open game exists: reload the list so the link to it appears.
      if (error instanceof GeoActionError && error.status === 'busy') setReload((v) => v + 1);
    } finally {
      done();
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link to="/geo" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white"><ArrowLeft size={16} /> Solo oder Duell</Link>
          <p className="eyebrow">Privater Spielmodus · Duell</p>
          <h1 className="h-title mt-2 flex items-center gap-3"><Globe2 className="text-sky-200" /> Geo Challenge</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">
            Zwei Spieler, derselbe Ort, eine Weltkarte: Wer näher tippt, holt mehr Punkte. Geo Challenge hat eigene Statistiken
            und beeinflusst weder XP, Level noch Ranglisten.
          </p>
        </div>
        {access.role === 'owner' && (
          <Link to="/geo/admin" className="btn btn-ghost"><Crown size={16} /> Verwaltung</Link>
        )}
      </header>

      {provider === 'mock' && (
        <p role="note" className="card border-amber-300/15 p-4 text-sm text-amber-100">
          Testmodus: Es ist kein Google-Maps-Schlüssel eingerichtet. Spiele nutzen generierte Testszenen und eine vereinfachte Karte, kein echtes Street View.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="card space-y-5 p-5" aria-labelledby="geo-new-game">
          <h2 id="geo-new-game" className="font-display text-xl font-semibold text-white">Neues Spiel</h2>
          {openGame ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-300">
                Du hast bereits ein {openGame.status === 'lobby' ? 'offenes Spiel in der Lobby' : 'laufendes Spiel'}
                {openGame.opponentName ? ` gegen ${openGame.opponentName}` : ''}.
              </p>
              <Link to={`/geo/game/${openGame.id}`} className="btn btn-primary">{openGame.status === 'lobby' ? 'Zur Lobby' : 'Weiterspielen'}</Link>
            </div>
          ) : (
            <>
              <GeoSettingsForm value={settings} onChange={(next) => { requestId.current = null; setSettings(next); }} disabled={creating} />
              {createError && <p role="alert" className="text-sm text-red-200">{createError}</p>}
              <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={creating || validateGeoSettings(settings) !== null}>
                {creating ? 'Lobby wird erstellt …' : 'Lobby erstellen'}
              </button>
              <p className="text-xs text-slate-500">Danach schickst du den Lobby-Link an einen freigeschalteten Freund.</p>
            </>
          )}
        </section>

        <div className="space-y-6">
          <section aria-labelledby="geo-stats" className="space-y-3">
            <h2 id="geo-stats" className="font-display text-xl font-semibold text-white">Deine Geo-Statistik</h2>
            {stats.status === 'loading' && <p role="status" className="text-sm text-slate-400">Statistik wird geladen …</p>}
            {stats.status === 'error' && <RetryLine message={stats.message} onRetry={() => setReload((v) => v + 1)} />}
            {stats.status === 'ready' && (
              stats.data.games === 0 ? (
                <p className="card p-4 text-sm text-slate-400">Noch keine abgeschlossenen Spiele.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <StatTile icon={<Swords size={20} />} label="Spiele" value={stats.data.games} sub={`${stats.data.wins} S · ${stats.data.draws} U · ${stats.data.losses} N`} />
                  <StatTile icon={<Trophy size={20} />} label="Punkte" value={formatPoints(stats.data.totalPoints)} sub={stats.data.averagePoints !== null ? `Ø ${formatPoints(stats.data.averagePoints)} pro Runde` : undefined} />
                  <StatTile icon={<Target size={20} />} label="Ø Entfernung" value={formatDistance(stats.data.averageDistanceKm)} sub={`${stats.data.roundsGuessed} Tipps`} />
                  <StatTile icon={<Medal size={20} />} label="Beste Runde" value={stats.data.bestPoints !== null ? formatPoints(stats.data.bestPoints) : '–'} sub={`${stats.data.perfectRounds}× 5.000 Punkte`} />
                </div>
              )
            )}
          </section>

          <section aria-labelledby="geo-games" className="space-y-3">
            <h2 id="geo-games" className="font-display text-xl font-semibold text-white">Letzte Spiele</h2>
            {games.status === 'loading' && <p role="status" className="text-sm text-slate-400">Spiele werden geladen …</p>}
            {games.status === 'error' && <RetryLine message={games.message} onRetry={() => setReload((v) => v + 1)} />}
            {games.status === 'ready' && games.data.length === 0 && <p className="card p-4 text-sm text-slate-400">Du hast noch kein Spiel gespielt.</p>}
            {games.status === 'ready' && games.data.length > 0 && (
              <ul className="card divide-y divide-white/[0.06] p-0">
                {games.data.slice(0, 8).map((game) => (
                  <li key={game.id}>
                    <Link to={`/geo/game/${game.id}`} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-white/[0.03]">
                      <span className="min-w-0 truncate text-slate-200">{game.opponentName ? `gegen ${game.opponentName}` : game.opponentDeleted ? 'gegen ein gelöschtes Konto' : 'ohne Gegner'} · {modeLabel(game.mode)} · {game.roundCount} Runden</span>
                      <span className="shrink-0 text-xs text-slate-500">{game.status === 'finished' ? dateFormat.format(new Date(game.createdAt)) : game.status === 'lobby' ? 'Lobby' : 'Läuft'}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <InvitationsPanel userId={userId} access={access} />
    </div>
  );
}

