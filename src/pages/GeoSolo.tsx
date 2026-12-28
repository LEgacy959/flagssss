import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Medal, Play, Target, Trophy, User } from 'lucide-react';
import { StatTile } from '../components/ui';
import { GeoGate, errorMessage, timedSignal } from '../components/geo/GeoGate';
import { GeoSettingsForm } from '../components/geo/GeoSettingsForm';
import { RetryLine, dateFormat } from '../components/geo/InvitationsPanel';
import type { Load } from '../components/geo/InvitationsPanel';
import { activeProvider } from '../components/geo/googleMaps';
import {
  DEFAULT_GEO_SETTINGS, GEO_CONTINENTS, GEO_MODES, continentLabel, formatDistance, formatPoints, modeLabel, validateSoloSettings,
} from '../lib/geo/config';
import type { GeoSettings } from '../lib/geo/config';
import { GeoActionError } from '../services/geoService';
import { createSoloGame, fetchSoloStats, listSoloGames } from '../services/geoSoloService';
import type { GeoSoloListItem, GeoSoloStats } from '../services/geoSoloService';

export default function GeoSolo() {
  return <GeoGate>{({ userId }) => <SoloHub key={userId} userId={userId} />}</GeoGate>;
}

function SoloHub({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<GeoSettings>({ ...DEFAULT_GEO_SETTINGS, graceSeconds: null });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [games, setGames] = useState<Load<GeoSoloListItem[]>>({ status: 'loading' });
  const [stats, setStats] = useState<Load<GeoSoloStats>>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  // One ID per create attempt, kept across retries: a lost response leads to the game that was already created.
  const requestId = useRef<string | null>(null);
  const provider = activeProvider();

  useEffect(() => {
    let active = true;
    const { signal, done } = timedSignal();
    setGames({ status: 'loading' });
    setStats({ status: 'loading' });
    void Promise.allSettled([listSoloGames(userId, signal), fetchSoloStats(userId, signal)]).then(([g, s]) => {
      done();
      if (!active) return;
      setGames(g.status === 'fulfilled' ? { status: 'ready', data: g.value } : { status: 'error', message: errorMessage(g.reason) });
      setStats(s.status === 'fulfilled' ? { status: 'ready', data: s.value } : { status: 'error', message: errorMessage(s.reason) });
    });
    return () => { active = false; done(); };
  }, [userId, reload]);

  const openGame = games.status === 'ready' ? games.data.find((g) => g.status === 'running') : undefined;
  const retry = () => setReload((v) => v + 1);

  const start = async () => {
    setCreating(true);
    setCreateError(null);
    const { signal, done } = timedSignal();
    try {
      requestId.current ??= crypto.randomUUID();
      const id = await createSoloGame(userId, provider, settings, requestId.current, signal);
      requestId.current = null;
      navigate(`/geo/solo/${id}`);
    } catch (error) {
      setCreateError(errorMessage(error));
      // Another open game exists: reload the list so the link to it appears.
      if (error instanceof GeoActionError && error.status === 'busy') retry();
    } finally {
      done();
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <Link to="/geo" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white"><ArrowLeft size={16} /> Solo oder Duell</Link>
        <p className="eyebrow">Geo Challenge · Solo</p>
        <h1 className="h-title mt-2 flex items-center gap-3"><User className="text-emerald-200" /> Solo spielen</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">
          Du spielst allein gegen die Weltkarte, bis zu 5.000 Punkte pro Runde. Solo-Spiele haben eigene Statistiken und
          beeinflussen weder Duelle noch XP, Level oder Ranglisten.
        </p>
      </header>

      {provider === 'mock' && (
        <p role="note" className="card border-amber-300/15 p-4 text-sm text-amber-100">
          Testmodus: Es ist kein Google-Maps-Schlüssel eingerichtet. Spiele nutzen generierte Testszenen und eine vereinfachte Karte, kein echtes Street View.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="card space-y-5 p-5" aria-labelledby="geo-solo-new">
          <h2 id="geo-solo-new" className="font-display text-xl font-semibold text-white">Neues Solo-Spiel</h2>
          {openGame ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-300">
                Du hast ein laufendes Solo-Spiel ({modeLabel(openGame.mode)}, {openGame.roundCount} Runden, bisher {formatPoints(openGame.points)} Punkte).
                Spiele es zu Ende oder beende es im Spiel, um ein neues zu starten.
              </p>
              <Link to={`/geo/solo/${openGame.id}`} className="btn btn-primary">Weiterspielen</Link>
            </div>
          ) : (
            <>
              <GeoSettingsForm solo value={settings} onChange={(next) => { requestId.current = null; setSettings(next); }} disabled={creating} />
              {createError && <p role="alert" className="text-sm text-red-200">{createError}</p>}
              <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={creating || games.status === 'loading' || validateSoloSettings(settings) !== null}>
                <Play size={16} /> {creating ? 'Spiel wird gestartet …' : 'Solo-Spiel starten'}
              </button>
            </>
          )}
        </section>

        <div className="space-y-6">
          <section aria-labelledby="geo-solo-stats" className="space-y-3">
            <h2 id="geo-solo-stats" className="font-display text-xl font-semibold text-white">Deine Solo-Statistik</h2>
            {stats.status === 'loading' && <p role="status" className="text-sm text-slate-400">Statistik wird geladen …</p>}
            {stats.status === 'error' && <RetryLine message={stats.message} onRetry={retry} />}
            {stats.status === 'ready' && (stats.data.games === 0
              ? <p className="card p-4 text-sm text-slate-400">Noch keine abgeschlossenen Solo-Spiele.</p>
              : <SoloStats stats={stats.data} />)}
          </section>

          <section aria-labelledby="geo-solo-games" className="space-y-3">
            <h2 id="geo-solo-games" className="font-display text-xl font-semibold text-white">Letzte Solo-Spiele</h2>
            {games.status === 'loading' && <p role="status" className="text-sm text-slate-400">Spiele werden geladen …</p>}
            {games.status === 'error' && <RetryLine message={games.message} onRetry={retry} />}
            {games.status === 'ready' && games.data.length === 0 && <p className="card p-4 text-sm text-slate-400">Du hast noch kein Solo-Spiel gespielt.</p>}
            {games.status === 'ready' && games.data.length > 0 && (
              <ul className="card divide-y divide-white/[0.06] p-0">
                {games.data.slice(0, 8).map((game) => (
                  <li key={game.id}>
                    <Link to={`/geo/solo/${game.id}`} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-white/[0.03]">
                      <span className="min-w-0 truncate text-slate-200">{formatPoints(game.points)} Punkte · {modeLabel(game.mode)} · {game.roundCount} Runden</span>
                      <span className="shrink-0 text-xs text-slate-500">{game.status === 'running' ? 'Läuft' : dateFormat.format(new Date(game.createdAt))}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function SoloStats({ stats }: { stats: GeoSoloStats }) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <StatTile icon={<Trophy size={20} />} label="Highscore" value={formatPoints(stats.highScore ?? 0)} sub="bestes Spiel" />
        <StatTile icon={<User size={20} />} label="Spiele" value={stats.games} sub={`${stats.rounds} Runden`} />
        <StatTile icon={<Medal size={20} />} label="Punkte" value={formatPoints(stats.totalPoints)} sub={`Ø ${formatPoints(stats.averageGamePoints ?? 0)} pro Spiel · Ø ${formatPoints(stats.averageRoundPoints ?? 0)} pro Runde`} />
        <StatTile icon={<Target size={20} />} label="Beste Entfernung" value={stats.bestDistanceKm === null ? '–' : formatDistance(stats.bestDistanceKm)} />
      </div>
      <div className="card space-y-4 p-4 text-sm">
        <Breakdown title="Highscore nach Spiellänge" rows={stats.highScores.map((h) => ({ key: String(h.roundCount), label: `${h.roundCount} Runden`, value: `${formatPoints(h.points)} Punkte` }))} />
        <Breakdown title="Nach Spielmodus" rows={GEO_MODES.flatMap(({ id }) => {
          const m = stats.byMode.find((entry) => entry.mode === id);
          return m ? [{ key: id, label: modeLabel(id), value: `${m.games} ${m.games === 1 ? 'Spiel' : 'Spiele'} · Ø ${formatPoints(m.averageRoundPoints)} pro Runde` }] : [];
        })} />
        <Breakdown title="Gespielte Kontinente" rows={GEO_CONTINENTS.flatMap(({ id }) => {
          const c = stats.byContinent.find((entry) => entry.continent === id);
          return c ? [{ key: id, label: continentLabel(id), value: `${c.rounds} ${c.rounds === 1 ? 'Runde' : 'Runden'} · Ø ${formatPoints(c.averageRoundPoints)}` }] : [];
        })} />
      </div>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: { key: string; label: string; value: string }[] }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">{title}</h3>
      <dl className="mt-1 divide-y divide-white/[0.05]">
        {rows.map((row) => (
          <div key={row.key} className="flex justify-between gap-3 py-1.5">
            <dt className="text-slate-300">{row.label}</dt>
            <dd className="text-right tabular-nums text-white">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
