import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronDown, ChevronUp, Clock, Flag, Map as MapIcon, Trophy } from 'lucide-react';
import { GeoGate, GeoPanel, errorMessage, timedSignal } from '../components/geo/GeoGate';
import { GuessMap } from '../components/geo/GuessMap';
import type { GuessMapResult } from '../components/geo/GuessMap';
import { StreetViewStage } from '../components/geo/StreetViewStage';
import {
  GEO_MARKER_COLORS, clockOffset, continentLabel, formatCountdown, formatDistance, formatDuration, formatPoints, modeLabel,
  remainingMs, secondsLabel,
} from '../lib/geo/config';
import { GeoActionError } from '../services/geoService';
import type { GeoLatLng } from '../services/geoService';
import { fetchSoloState, leaveSoloGame, startNextSoloRound, submitSoloGuess } from '../services/geoSoloService';
import type { GeoSoloResult, GeoSoloState } from '../services/geoSoloService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FATAL = ['forbidden', 'unavailable', 'feature_disabled', 'offline', 'account_changed', 'not_installed'];

export default function GeoSoloGame() {
  const { gameId = '' } = useParams();
  if (!UUID.test(gameId)) {
    return <GeoPanel title="Spiel nicht gefunden"><p className="text-slate-400">Dieser Link ist ungültig.</p><Link to="/geo/solo" className="btn btn-ghost">Zum Solo-Modus</Link></GeoPanel>;
  }
  return <GeoGate>{({ userId }) => <SoloScreen key={`${userId}:${gameId}`} userId={userId} gameId={gameId} />}</GeoGate>;
}

/** Time until the next request. Without an opponent the state only changes at server deadlines or by own actions. */
export function nextSoloPoll(state: GeoSoloState): number {
  const { round } = state;
  let delay = 15_000;
  if (round.scored) return delay;
  const serverNow = Date.parse(state.serverNow);
  if (!round.scene && round.startsAt) delay = Math.min(delay, Date.parse(round.startsAt) - serverNow + 100);
  // The server scores a timeout one second after the deadline.
  if (round.deadline) delay = Math.min(delay, Date.parse(round.deadline) - serverNow + 1_200);
  return Math.max(300, delay);
}

/** Follows the authoritative server state. Stale responses (older request, other account, unmounted) are ignored. */
function useSoloGame(userId: string, gameId: string) {
  const [state, setState] = useState<GeoSoloState | null>(null);
  const [offset, setOffset] = useState(0);
  const [fatal, setFatal] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const sequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    const id = ++sequence.current;
    const { signal, done } = timedSignal(8_000);
    const sentAt = Date.now();
    let delay = 3_000;
    try {
      const next = await fetchSoloState(userId, gameId, signal);
      if (id !== sequence.current) return;
      setOffset(clockOffset(next.serverNow, sentAt, Date.now()));
      setState(next);
      setWarning(null);
      if (next.game.status !== 'running') return;
      delay = nextSoloPoll(next);
    } catch (error) {
      if (id !== sequence.current) return;
      if (error instanceof GeoActionError && FATAL.includes(error.status)) {
        setFatal(error.status === 'unavailable' ? 'Dieses Solo-Spiel gibt es nicht oder es gehört nicht zu deinem Konto.' : error.message);
        return;
      }
      setWarning('Verbindung unterbrochen. Neuer Versuch läuft …');
    } finally {
      done();
    }
    timer.current = setTimeout(() => void refresh(), delay);
  }, [userId, gameId]);

  useEffect(() => {
    void refresh();
    return () => {
      sequence.current += 1;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [refresh]);

  return { state, offset, fatal, warning, refresh };
}

function SoloScreen({ userId, gameId }: { userId: string; gameId: string }) {
  const { state, offset, fatal, warning, refresh } = useSoloGame(userId, gameId);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The last round's result is shown before the overview, but only to someone who just played it.
  const [playing, setPlaying] = useState(false);
  const mounted = useRef(true);
  const status = state?.game.status;
  const progress = state ? `${state.round.roundNo}:${state.round.scored}` : '';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { if (status === 'running') setPlaying(true); }, [status]);
  // An error of an earlier step is obsolete once the server state moved on.
  useEffect(() => setActionError(null), [progress]);

  const act = async (run: (signal: AbortSignal) => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    const { signal, done } = timedSignal();
    try {
      await run(signal);
    } catch (error) {
      if (mounted.current) setActionError(errorMessage(error));
    } finally {
      done();
    }
    if (!mounted.current) return;
    await refresh();
    if (mounted.current) setBusy(false);
  };

  if (fatal) {
    return <GeoPanel title="Geo Challenge · Solo"><p role="alert" className="text-red-200">{fatal}</p><Link to="/geo/solo" className="btn btn-ghost">Zum Solo-Modus</Link></GeoPanel>;
  }
  if (!state) {
    return warning
      ? <GeoPanel title="Geo Challenge · Solo"><p role="alert" className="text-red-200">{warning}</p></GeoPanel>
      : <p role="status" className="text-sm text-slate-400">Spiel wird geladen …</p>;
  }
  if (state.game.status === 'aborted') {
    return <GeoPanel title="Spiel beendet"><p className="text-slate-400">Du hast dieses Solo-Spiel vorzeitig beendet. Es zählt nicht für deine Statistik.</p><Link to="/geo/solo" className="btn btn-primary">Zum Solo-Modus</Link></GeoPanel>;
  }
  if (state.game.status === 'finished' && !playing) return <SoloSummary state={state} />;
  return (
    <SoloPlay
      state={state}
      offset={offset}
      busy={busy}
      problem={actionError ?? warning}
      onGuess={(guess, round) => void act((signal) => submitSoloGuess(userId, gameId, round, guess, signal))}
      onNext={(round) => void act((signal) => startNextSoloRound(userId, gameId, round, signal))}
      onLeave={() => void act((signal) => leaveSoloGame(userId, gameId, signal))}
      onOverview={() => setPlaying(false)}
    />
  );
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Stable per round: refreshed state must not make the map fit its view again. */
function useMapResult(result: GeoSoloResult | null): GuessMapResult | undefined {
  const key = result ? `${result.roundNo}:${result.guess ? 1 : 0}` : '';
  // A scored round never changes, so its key identifies it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (result ? {
    target: result.target,
    guesses: result.guess ? [{ label: 'Dein Tipp', color: GEO_MARKER_COLORS.me, position: result.guess }] : [],
  } : undefined), [key]);
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
      <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: GEO_MARKER_COLORS.target }} aria-hidden="true" /> Tatsächlicher Standort</li>
      <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: GEO_MARKER_COLORS.me }} aria-hidden="true" /> Dein Tipp</li>
    </ul>
  );
}

function SoloResultCard({ result }: { result: GeoSoloResult }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-white">Runde {result.roundNo}</h2>
        <span className="chip text-sm">{continentLabel(result.continent)}</span>
      </div>
      <dl className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-emerald-300/30 bg-emerald-300/[0.06] p-3">
          <dt className="text-xs text-slate-400">Punkte</dt>
          <dd className="mt-1 font-display text-2xl font-semibold tabular-nums text-white">{formatPoints(result.points)}</dd>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
          <dt className="text-xs text-slate-400">Entfernung</dt>
          <dd className="mt-1 font-display text-2xl font-semibold tabular-nums text-white">{formatDistance(result.distanceKm)}</dd>
        </div>
      </dl>
      {!result.guess && <p className="text-sm text-amber-200">Die Zeit ist abgelaufen, bevor du einen Tipp abgegeben hast.</p>}
      <Legend />
    </div>
  );
}

interface SoloPlayProps {
  state: GeoSoloState;
  offset: number;
  busy: boolean;
  problem: string | null;
  onGuess: (guess: GeoLatLng, round: number) => void;
  onNext: (finishedRound: number) => void;
  onLeave: () => void;
  onOverview: () => void;
}

function SoloPlay({ state, offset, busy, problem, onGuess, onNext, onLeave, onOverview }: SoloPlayProps) {
  const now = useNow();
  const { round, game } = state;
  const [marker, setMarker] = useState<GeoLatLng | null>(null);
  const [mapOpen, setMapOpen] = useState(true);
  const [confirmLeave, setConfirmLeave] = useState(false);
  useEffect(() => setMarker(null), [round.roundNo]);

  const result = round.scored ? state.results.find((r) => r.roundNo === round.roundNo) ?? null : null;
  const mapResult = useMapResult(result);
  const startsIn = remainingMs(round.startsAt, offset, now) ?? 0;
  const left = remainingMs(round.deadline, offset, now);
  const total = state.results.reduce((sum, r) => sum + r.points, 0);

  return (
    <section className="fixed inset-0 z-50 flex flex-col bg-ink-950" aria-label="Geo Challenge Solo-Runde">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-ink-950/95 px-3 py-2 sm:px-4">
        <div className="flex items-center gap-2 text-sm sm:gap-3">
          <span className="font-display font-semibold text-white">Runde {round.roundNo}/{game.roundCount}</span>
          <span className="chip text-emerald-200">Solo</span>
          <span className="chip">{modeLabel(game.mode)}</span>
        </div>
        {round.scene && (
          <div className={`flex items-center gap-2 rounded-lg px-3 py-1 font-display text-lg tabular-nums ${left !== null && left < 10_000 ? 'bg-red-500/20 text-red-100' : 'bg-white/[0.05] text-white'}`} role="timer" aria-label="Verbleibende Zeit">
            <Clock size={16} /> {formatCountdown(left)}
          </div>
        )}
        <div className="flex items-center gap-2 text-xs">
          <span className="chip tabular-nums">{formatPoints(total)} Punkte</span>
          {game.status === 'running' && (confirmLeave ? (
            <>
              <button type="button" className="btn btn-ghost min-h-9 text-red-200" onClick={onLeave} disabled={busy}>Wirklich beenden</button>
              <button type="button" className="btn btn-ghost min-h-9" onClick={() => setConfirmLeave(false)}>Weiterspielen</button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost min-h-9" onClick={() => setConfirmLeave(true)} aria-label="Solo-Spiel beenden"><Flag size={14} /> Beenden</button>
          ))}
        </div>
      </div>
      {problem && <p role="alert" className="bg-red-500/15 px-4 py-2 text-sm text-red-100">{problem}</p>}

      <div className="relative min-h-0 flex-1">
        {result && mapResult ? (
          <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_24rem] lg:grid-rows-1">
            <GuessMap provider={game.provider} marker={null} result={mapResult} label={`Ergebnis von Runde ${result.roundNo}`} />
            <div className="space-y-4 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <SoloResultCard result={result} />
              {game.status === 'finished'
                ? <button type="button" className="btn btn-primary w-full" onClick={onOverview}>Zur Gesamtübersicht</button>
                : <button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => onNext(round.roundNo)}>Nächste Runde</button>}
            </div>
          </div>
        ) : round.scene ? (
          <>
            <StreetViewStage key={`${round.roundNo}:${round.scene.panoRef}`} provider={game.provider} scene={round.scene} mode={game.mode} />
            <div className={`absolute bottom-3 right-3 z-30 flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-ink-900/95 shadow-2xl transition-all ${mapOpen ? 'h-[55vh] w-[calc(100vw-1.5rem)] sm:h-[22rem] sm:w-[28rem] lg:h-[26rem] lg:w-[34rem]' : 'h-auto w-auto'}`}>
              <button type="button" className="flex min-h-11 items-center justify-between gap-2 px-3 text-sm font-medium text-white" aria-expanded={mapOpen} onClick={() => setMapOpen((v) => !v)}>
                <span className="flex items-center gap-2"><MapIcon size={16} /> Karte</span>
                {mapOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
              </button>
              {mapOpen && (
                <>
                  <div className="min-h-0 flex-1">
                    <GuessMap provider={game.provider} marker={marker} onPick={busy ? undefined : setMarker} label="Weltkarte für deinen Tipp" />
                  </div>
                  <div className="p-2">
                    <button type="button" className="btn btn-primary w-full" disabled={!marker || busy} onClick={() => marker && onGuess(marker, round.roundNo)}>
                      {marker ? 'Tipp abgeben' : 'Setze einen Punkt auf der Karte'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </>
        ) : startsIn > 0 ? (
          <div className="grid h-full place-items-center">
            <div className="text-center" role="status">
              <div className="text-sm uppercase tracking-[0.2em] text-slate-400">Runde {round.roundNo}</div>
              <div className="mt-2 font-display text-6xl font-semibold text-white">{Math.ceil(startsIn / 1000)}</div>
            </div>
          </div>
        ) : (
          <p role="status" className="grid h-full place-items-center text-sm text-slate-400">Runde wird geladen …</p>
        )}
      </div>
    </section>
  );
}

function SoloSummary({ state }: { state: GeoSoloState }) {
  const { summary, game, results } = state;
  const [selected, setSelected] = useState(summary?.bestRound ?? 1);
  const result = results.find((r) => r.roundNo === selected) ?? null;
  const mapResult = useMapResult(result);
  if (!summary) return <p role="status" className="text-sm text-slate-400">Ergebnis wird geladen …</p>;
  const roundLine = (roundNo: number) => {
    const r = results.find((entry) => entry.roundNo === roundNo);
    return r ? `Runde ${roundNo} · ${formatPoints(r.points)} Punkte · ${formatDistance(r.distanceKm)}` : `Runde ${roundNo}`;
  };
  const facts: [string, string][] = [
    ['Ø Punkte pro Runde', formatPoints(summary.averagePoints)],
    ['Gesamtdistanz', formatDistance(summary.distanceKm)],
    ['Ø Entfernung', formatDistance(summary.averageDistanceKm)],
    ['Dauer', formatDuration(summary.durationSeconds)],
    ['Beste Runde', roundLine(summary.bestRound)],
    ['Schlechteste Runde', roundLine(summary.worstRound)],
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="text-center">
        <p className="eyebrow">Geo Challenge · Solo · Endergebnis</p>
        <h1 className="h-title mt-2 flex items-center justify-center gap-3"><Trophy className="text-amber-200" /> {formatPoints(summary.points)} Punkte</h1>
        <p className="mt-2 text-sm text-slate-400">
          von {formatPoints(game.roundCount * 5000)} möglichen · {modeLabel(game.mode)} · {game.roundCount} Runden · Ratezeit {secondsLabel(game.guessSeconds)}
        </p>
        <p className="mt-1 text-sm text-slate-500">{game.continents.map(continentLabel).join(', ')}</p>
      </header>
      <section className="card p-5" aria-label="Gesamtwertung">
        <dl className="grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
          {facts.map(([label, value]) => (
            <div key={label} className={label.endsWith('Runde') && !label.startsWith('Ø') ? 'col-span-2' : ''}>
              <dt className="text-slate-500">{label}</dt>
              <dd className="mt-0.5 font-display text-lg font-semibold tabular-nums text-white">{value}</dd>
            </div>
          ))}
        </dl>
        {summary.missedRounds > 0 && (
          <p className="mt-4 text-xs text-slate-500">
            {summary.missedRounds === 1 ? '1 Runde' : `${summary.missedRounds} Runden`} ohne Tipp: 0 Punkte, in den Entfernungen nicht enthalten.
          </p>
        )}
      </section>
      {result && mapResult && (
        <section className="card grid gap-0 overflow-hidden p-0 lg:grid-cols-[minmax(0,1fr)_22rem]" aria-label="Rundenübersicht">
          <div className="h-[22rem] lg:h-[32rem]"><GuessMap provider={game.provider} marker={null} result={mapResult} label={`Ergebnis von Runde ${result.roundNo}`} /></div>
          <div className="flex flex-col gap-4 p-4 lg:h-[32rem]">
            <SoloResultCard result={result} />
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto" aria-label="Alle Runden">
              {results.map((r) => (
                <li key={r.roundNo}>
                  <button
                    type="button"
                    aria-pressed={r.roundNo === selected}
                    className={`flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-3 text-sm tabular-nums ${r.roundNo === selected ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:bg-white/[0.05]'}`}
                    onClick={() => setSelected(r.roundNo)}
                  >
                    <span>Runde {r.roundNo}</span>
                    <span>{formatDistance(r.distanceKm)}</span>
                    <span>{formatPoints(r.points)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Link to="/geo/solo" className="btn btn-primary">Neues Solo-Spiel</Link>
        <Link to="/geo" className="btn btn-ghost">Zur Geo Challenge</Link>
      </div>
    </div>
  );
}
