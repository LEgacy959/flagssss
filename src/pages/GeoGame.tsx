import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp, Clock, Copy, Flag, Map as MapIcon, Trophy, Users } from 'lucide-react';
import { GeoGate, GeoPanel, errorMessage, timedSignal } from '../components/geo/GeoGate';
import { GeoSettingsForm } from '../components/geo/GeoSettingsForm';
import { GuessMap } from '../components/geo/GuessMap';
import type { GuessMapResult } from '../components/geo/GuessMap';
import { StreetViewStage } from '../components/geo/StreetViewStage';
import {
  GEO_MARKER_COLORS, clockOffset, continentLabel, formatCountdown, formatDistance, formatPoints, graceLabel, modeLabel,
  remainingMs, secondsLabel, validateGeoSettings,
} from '../lib/geo/config';
import type { GeoSettings } from '../lib/geo/config';
import { GeoActionError, fetchGameState, gameAction, joinGame, submitGuess, updateGame } from '../services/geoService';
import type { GeoGameAction, GeoGameState, GeoLatLng, GeoRoundResult } from '../services/geoService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function GeoGame() {
  const { gameId = '' } = useParams();
  if (!UUID.test(gameId)) {
    return <GeoPanel title="Spiel nicht gefunden"><p className="text-slate-400">Dieser Link ist ungültig.</p><Link to="/geo" className="btn btn-ghost">Zur Geo Challenge</Link></GeoPanel>;
  }
  return <GeoGate>{({ userId }) => <GameScreen key={`${userId}:${gameId}`} userId={userId} gameId={gameId} />}</GeoGate>;
}

type Fatal = { message: string } | null;

/** Polls the authoritative server state. Stale responses (older request, other account, unmounted) are ignored. */
export function useGeoGame(userId: string, gameId: string) {
  const [state, setState] = useState<GeoGameState | null>(null);
  const [offset, setOffset] = useState(0);
  const [fatal, setFatal] = useState<Fatal>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const sequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const poll = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    const id = ++sequence.current;
    const { signal, done } = timedSignal(8_000);
    const sentAt = Date.now();
    let next: GeoGameState | null = null;
    try {
      next = await fetchGameState(userId, gameId, signal);
      if (!alive.current || id !== sequence.current) return;
      setOffset(clockOffset(next.serverNow, sentAt, Date.now()));
      setState(next);
      setWarning(null);
    } catch (error) {
      if (!alive.current || id !== sequence.current) return;
      if (error instanceof GeoActionError && ['forbidden', 'unavailable', 'feature_disabled', 'offline', 'account_changed', 'not_installed'].includes(error.status)) {
        setFatal({ message: error.status === 'unavailable' ? 'Dieses Spiel gibt es nicht oder du nimmst nicht daran teil.' : error.message });
        return;
      }
      setWarning('Verbindung unterbrochen. Neuer Versuch läuft …');
    } finally {
      done();
    }
    if (!alive.current || id !== sequence.current) return;
    const status = next?.game.status;
    if (status === 'finished' || status === 'cancelled') return;
    // Poll again soon, and right after the next server deadline (closing has a 1 s settling margin).
    let delay = status === 'lobby' ? 2_000 : 1_500;
    const round = next?.round;
    if (next && round) {
      const serverNow = Date.parse(next.serverNow);
      for (const at of [round.startsAt, round.closesAt]) {
        if (!at) continue;
        const until = Date.parse(at) - serverNow + (at === round.closesAt ? 1_200 : 100);
        if (until > 0 && until < delay) delay = until;
      }
    }
    timer.current = setTimeout(() => void poll(), next ? delay : 3_000);
  }, [userId, gameId]);

  useEffect(() => {
    alive.current = true;
    void poll();
    return () => {
      alive.current = false;
      sequence.current += 1;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poll]);

  return { state, offset, fatal, warning, refresh: poll };
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function GameScreen({ userId, gameId }: { userId: string; gameId: string }) {
  const { state, offset, fatal, warning, refresh } = useGeoGame(userId, gameId);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = useCallback(async (run: (signal: AbortSignal) => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    const { signal, done } = timedSignal();
    try {
      await run(signal);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      done();
      setBusy(false);
      void refresh();
    }
  }, [refresh]);

  if (fatal) {
    return <GeoPanel title="Geo Challenge"><p role="alert" className="text-red-200">{fatal.message}</p><Link to="/geo" className="btn btn-ghost">Zur Übersicht</Link></GeoPanel>;
  }
  if (!state) {
    return warning
      ? <GeoPanel title="Geo Challenge"><p role="alert" className="text-red-200">{warning}</p></GeoPanel>
      : <p role="status" className="text-sm text-slate-400">Spiel wird geladen …</p>;
  }

  const action = (name: GeoGameAction) => act((signal) => gameAction(userId, gameId, name, signal));
  const shared = { state, offset, busy, actionError, warning, action };

  if (state.game.status === 'cancelled') {
    return <GeoPanel title="Spiel beendet"><p className="text-slate-400">Diese Lobby wurde geschlossen.</p><Link to="/geo" className="btn btn-ghost">Zur Übersicht</Link></GeoPanel>;
  }
  if (state.game.status === 'lobby') {
    return (
      <Lobby
        {...shared}
        onJoin={() => act((signal) => joinGame(userId, gameId, signal))}
        onUpdate={(settings) => act((signal) => updateGame(userId, gameId, settings, signal))}
      />
    );
  }
  if (state.game.status === 'finished') return <Summary state={state} />;
  return <PlayScreen {...shared} onGuess={(guess, round) => act((signal) => submitGuess(userId, gameId, round, guess, signal))} />;
}

type SharedProps = {
  state: GeoGameState;
  offset: number;
  busy: boolean;
  actionError: string | null;
  warning: string | null;
  action: (name: GeoGameAction) => Promise<void>;
};

function playerName(state: GeoGameState, id: string | null | undefined): string {
  if (!id) return 'Niemand';
  if (id === state.me) return 'Du';
  // A participant without a profile deleted their account; finished games keep the result under a pseudonym.
  return state.players.find((p) => p.userId === id)?.username ?? 'Gelöschtes Konto';
}

function RulesList({ state }: { state: GeoGameState }) {
  const g = state.game;
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      <div><dt className="text-slate-500">Modus</dt><dd className="text-white">{modeLabel(g.mode)}</dd></div>
      <div><dt className="text-slate-500">Runden</dt><dd className="text-white">{g.roundCount}</dd></div>
      <div className="sm:col-span-2"><dt className="text-slate-500">Kontinente</dt><dd className="text-white">{g.continents.map(continentLabel).join(', ')}</dd></div>
      <div><dt className="text-slate-500">Ratezeit</dt><dd className="text-white">{secondsLabel(g.guessSeconds)}</dd></div>
      <div><dt className="text-slate-500">Nach dem ersten Tipp</dt><dd className="text-white">{graceLabel(g.graceSeconds)}</dd></div>
      <div><dt className="text-slate-500">Bilder</dt><dd className="text-white">{g.provider === 'google' ? 'Google Street View' : 'Testmodus (generiert)'}</dd></div>
    </dl>
  );
}

function Lobby({ state, busy, actionError, warning, action, onJoin, onUpdate }: SharedProps & { onJoin: () => Promise<void>; onUpdate: (s: GeoSettings) => Promise<void> }) {
  const g = state.game;
  const isHost = g.role === 'host';
  const guest = state.players.find((p) => p.role === 'guest');
  const host = state.players.find((p) => p.role === 'host');
  const [draft, setDraft] = useState<GeoSettings | null>(null);
  const [copied, setCopied] = useState(false);
  const link = `${typeof window === 'undefined' ? '' : window.location.origin}/geo/game/${g.id}`;
  const current: GeoSettings = { mode: g.mode, rounds: g.roundCount, continents: g.continents, guessSeconds: g.guessSeconds, graceSeconds: g.graceSeconds };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <p className="eyebrow">Geo Challenge · Lobby</p>
        <h1 className="h-title mt-2">Spiel vorbereiten</h1>
      </header>
      {warning && <p role="status" className="text-sm text-amber-200">{warning}</p>}

      <section className="card space-y-4 p-5" aria-labelledby="geo-lobby-players">
        <h2 id="geo-lobby-players" className="flex items-center gap-2 font-display text-lg font-semibold text-white"><Users size={18} /> Spieler</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          <li className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-4">
            <div className="text-xs uppercase tracking-[0.12em] text-slate-500">Gastgeber</div>
            <div className="mt-1 font-display text-lg text-white">{host ? playerName(state, host.userId) : '–'}</div>
            <div className="text-xs text-emerald-200">Bereit</div>
          </li>
          <li className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-4">
            <div className="text-xs uppercase tracking-[0.12em] text-slate-500">Mitspieler</div>
            <div className="mt-1 font-display text-lg text-white">{guest ? playerName(state, guest.userId) : 'Wartet …'}</div>
            <div className={`text-xs ${g.guestReady ? 'text-emerald-200' : 'text-slate-400'}`}>{guest ? (g.guestReady ? 'Bereit' : 'Noch nicht bereit') : 'Noch nicht beigetreten'}</div>
          </li>
        </ul>
        {isHost && !guest && (
          <div className="space-y-2">
            <label htmlFor="geo-lobby-link" className="text-sm text-slate-300">Schicke diesen Link an einen freigeschalteten Freund:</label>
            <div className="flex flex-wrap gap-2">
              <input id="geo-lobby-link" readOnly className="input min-w-0 flex-1 font-mono text-xs" value={link} onFocus={(event) => event.currentTarget.select()} />
              <button type="button" className="btn btn-ghost" onClick={() => void copy()}><Copy size={16} /> {copied ? 'Kopiert' : 'Kopieren'}</button>
            </div>
          </div>
        )}
      </section>

      <section className="card space-y-4 p-5" aria-labelledby="geo-lobby-rules">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="geo-lobby-rules" className="font-display text-lg font-semibold text-white">Spielregeln</h2>
          {isHost && !draft && <button type="button" className="btn btn-ghost" onClick={() => setDraft(current)} disabled={busy}>Regeln ändern</button>}
        </div>
        {draft ? (
          <div className="space-y-4">
            <GeoSettingsForm value={draft} onChange={setDraft} disabled={busy} />
            <div className="flex gap-2">
              <button type="button" className="btn btn-primary" disabled={busy || validateGeoSettings(draft) !== null} onClick={() => void onUpdate(draft).then(() => setDraft(null))}>Speichern</button>
              <button type="button" className="btn btn-ghost" onClick={() => setDraft(null)}>Abbrechen</button>
            </div>
            <p className="text-xs text-slate-500">Nach einer Änderung muss dein Mitspieler erneut bestätigen.</p>
          </div>
        ) : <RulesList state={state} />}
      </section>

      {actionError && <p role="alert" className="text-sm text-red-200">{actionError}</p>}
      <div className="flex flex-wrap gap-2">
        {g.role === 'visitor' && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void onJoin()}>Beitreten</button>}
        {g.role === 'guest' && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void action(g.guestReady ? 'unready' : 'ready')}>
            {g.guestReady ? 'Doch nicht bereit' : 'Teilnahme bestätigen'}
          </button>
        )}
        {isHost && (
          <button type="button" className="btn btn-primary" disabled={busy || !guest || !g.guestReady || draft !== null} onClick={() => void action('start')}>
            Spiel starten
          </button>
        )}
        {g.role !== 'visitor' && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void action('leave')}>{isHost ? 'Lobby schließen' : 'Lobby verlassen'}</button>}
        <Link to="/geo" className="btn btn-ghost">Zur Übersicht</Link>
      </div>
      {isHost && guest && !g.guestReady && <p role="status" className="text-sm text-slate-400">Warte, bis dein Mitspieler die Teilnahme bestätigt.</p>}
    </div>
  );
}

/** Keeps one value per key: polling creates new result objects every 1.5 s, but the map should not re-fit then. */
function useKeyed<T>(key: string, make: () => T): T {
  const ref = useRef<{ key: string; value: T } | null>(null);
  if (!ref.current || ref.current.key !== key) ref.current = { key, value: make() };
  return ref.current.value;
}

function resultForMap(state: GeoGameState, result: GeoRoundResult): GuessMapResult {
  return {
    target: result.target,
    guesses: result.guesses.map((g) => ({
      label: playerName(state, g.userId),
      color: g.userId === state.me ? GEO_MARKER_COLORS.me : GEO_MARKER_COLORS.opponent,
      position: { lat: g.lat, lng: g.lng },
    })),
  };
}

function RoundResultCard({ state, result }: { state: GeoGameState; result: GeoRoundResult }) {
  const opponentId = state.players.find((p) => p.userId !== state.me)?.userId ?? result.guesses.find((g) => g.userId !== state.me)?.userId;
  const rows = [state.me, opponentId].filter((id): id is string => Boolean(id)).map((id) => ({
    id,
    guess: result.guesses.find((g) => g.userId === id) ?? null,
  }));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-lg font-semibold text-white">Runde {result.roundNo}</h3>
        <span className="chip text-sm">{result.winner ? `${playerName(state, result.winner)} ${result.winner === state.me ? 'gewinnst' : 'gewinnt'} die Runde` : 'Unentschieden'}</span>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {rows.map(({ id, guess }) => (
          <li key={id} className={`rounded-xl border p-3 ${result.winner === id ? 'border-emerald-300/30 bg-emerald-300/[0.06]' : 'border-white/[0.07] bg-white/[0.03]'}`}>
            <div className="flex items-center gap-2 text-sm text-slate-300">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: id === state.me ? GEO_MARKER_COLORS.me : GEO_MARKER_COLORS.opponent }} aria-hidden="true" />
              {playerName(state, id)}
            </div>
            <div className="mt-1 font-display text-2xl font-semibold tabular-nums text-white">{formatPoints(guess?.points ?? 0)}</div>
            <div className="text-xs text-slate-400">{guess ? formatDistance(guess.distanceKm) : 'Kein Tipp abgegeben'}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlayScreen({ state, offset, busy, actionError, warning, action, onGuess }: SharedProps & { onGuess: (guess: GeoLatLng, round: number) => Promise<void> }) {
  const now = useNow(true);
  const round = state.round;
  const [marker, setMarker] = useState<GeoLatLng | null>(null);
  const [mapOpen, setMapOpen] = useState(true);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const roundNo = round?.roundNo ?? 0;

  useEffect(() => setMarker(null), [roundNo]);

  const startsIn = round?.startsAt ? remainingMs(round.startsAt, offset, now) : null;
  const countingDown = Boolean(round && !round.scene && !round.scored && startsIn !== null && startsIn > 0);
  const lastResult = state.results.length ? state.results[state.results.length - 1] : null;
  const showingResult = countingDown && lastResult !== null && lastResult.roundNo === roundNo - 1;
  const mapResult = useKeyed(showingResult && lastResult ? `round-${lastResult.roundNo}` : '', () => (showingResult && lastResult ? resultForMap(state, lastResult) : undefined));
  const left = round ? remainingMs(round.closesAt, offset, now) : null;
  const locked = Boolean(round?.myGuess);

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-ink-950/95 px-3 py-2 sm:px-4">
      <div className="flex items-center gap-3 text-sm">
        <span className="font-display font-semibold text-white">Runde {roundNo}/{state.game.roundCount}</span>
        <span className="chip">{modeLabel(state.game.mode)}</span>
      </div>
      {round?.scene && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-1 font-display text-lg tabular-nums ${left !== null && left < 10_000 ? 'bg-red-500/20 text-red-100' : 'bg-white/[0.05] text-white'}`} role="timer" aria-label="Verbleibende Zeit">
          <Clock size={16} /> {formatCountdown(left)}
        </div>
      )}
      <div className="flex items-center gap-2 text-xs">
        <span className={`chip ${locked ? 'text-emerald-200' : 'text-slate-300'}`}>{locked ? 'Dein Tipp: abgegeben' : 'Dein Tipp: offen'}</span>
        <span className={`chip ${round?.opponentGuessed ? 'text-emerald-200' : 'text-slate-300'}`}>{round?.opponentGuessed ? 'Gegner: getippt' : 'Gegner: denkt nach'}</span>
        {confirmLeave ? (
          <>
            <button type="button" className="btn btn-ghost min-h-9 text-red-200" onClick={() => void action('leave')} disabled={busy}>Wirklich aufgeben</button>
            <button type="button" className="btn btn-ghost min-h-9" onClick={() => setConfirmLeave(false)}>Weiterspielen</button>
          </>
        ) : (
          <button type="button" className="btn btn-ghost min-h-9" onClick={() => setConfirmLeave(true)} aria-label="Spiel aufgeben"><Flag size={14} /> Aufgeben</button>
        )}
      </div>
    </div>
  );

  return (
    <section className="fixed inset-0 z-50 flex flex-col bg-ink-950" aria-label="Geo Challenge Runde">
      {header}
      {(warning || actionError) && <p role="alert" className="bg-red-500/15 px-4 py-2 text-sm text-red-100">{actionError ?? warning}</p>}
      <div className="relative min-h-0 flex-1">
        {showingResult && lastResult && mapResult ? (
          <div className="grid h-full min-h-0 lg:grid-cols-[minmax(0,1fr)_24rem]">
            <div className="min-h-[45vh]"><GuessMap provider={state.game.provider} marker={null} result={mapResult} label={`Ergebnis von Runde ${lastResult.roundNo}`} /></div>
            <div className="space-y-4 overflow-y-auto p-4">
              <RoundResultCard state={state} result={lastResult} />
              <p role="status" className="text-sm text-slate-400">Nächste Runde in {Math.ceil((startsIn ?? 0) / 1000)} s</p>
              <button type="button" className="btn btn-primary w-full" disabled={busy || round?.readyNext} onClick={() => void action('next')}>
                {round?.readyNext ? 'Warte auf Mitspieler …' : 'Weiter'}
              </button>
            </div>
          </div>
        ) : countingDown ? (
          <div className="grid h-full place-items-center">
            <div className="text-center" role="status">
              <div className="text-sm uppercase tracking-[0.2em] text-slate-400">Runde {roundNo}</div>
              <div className="mt-2 font-display text-6xl font-semibold text-white">{Math.ceil((startsIn ?? 0) / 1000)}</div>
            </div>
          </div>
        ) : round?.scene ? (
          <>
            <StreetViewStage key={`${roundNo}:${round.scene.panoRef}`} provider={state.game.provider} scene={round.scene} mode={state.game.mode} />
            <div className={`absolute bottom-3 right-3 z-30 flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-ink-900/95 shadow-2xl transition-all ${mapOpen ? 'h-[55vh] w-[calc(100vw-1.5rem)] sm:h-[22rem] sm:w-[28rem] lg:h-[26rem] lg:w-[34rem]' : 'h-auto w-auto'}`}>
              <button type="button" className="flex min-h-11 items-center justify-between gap-2 px-3 text-sm font-medium text-white" aria-expanded={mapOpen} onClick={() => setMapOpen((v) => !v)}>
                <span className="flex items-center gap-2"><MapIcon size={16} /> Karte</span>
                {mapOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
              </button>
              {mapOpen && (
                <>
                  <div className="min-h-0 flex-1">
                    <GuessMap
                      provider={state.game.provider}
                      marker={round.myGuess ?? marker}
                      onPick={locked ? undefined : setMarker}
                      label="Weltkarte für deinen Tipp"
                    />
                  </div>
                  <div className="p-2">
                    {locked ? (
                      <p role="status" className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-emerald-400/10 text-sm text-emerald-100"><Check size={16} /> Tipp gesperrt – warte auf deinen Gegner</p>
                    ) : (
                      <button type="button" className="btn btn-primary w-full" disabled={!marker || busy} onClick={() => marker && void onGuess(marker, roundNo)}>
                        {marker ? 'Tipp abgeben' : 'Setze einen Punkt auf der Karte'}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </>
        ) : (
          <p role="status" className="grid h-full place-items-center text-sm text-slate-400">Runde wird ausgewertet …</p>
        )}
      </div>
    </section>
  );
}

function Summary({ state }: { state: GeoGameState }) {
  const summary = state.summary;
  const [selected, setSelected] = useState(state.results.length ? state.results[state.results.length - 1].roundNo : 0);
  const result = state.results.find((r) => r.roundNo === selected) ?? null;
  const mapResult = useKeyed(result ? `round-${result.roundNo}` : '', () => (result ? resultForMap(state, result) : undefined));
  if (!summary) return <p role="status" className="text-sm text-slate-400">Ergebnis wird geladen …</p>;
  const me = summary.players.find((p) => p.userId === state.me);
  const opponent = summary.players.find((p) => p.userId !== state.me);
  const headline = summary.winner === null ? 'Unentschieden' : summary.winner === state.me ? 'Du hast gewonnen!' : `${playerName(state, summary.winner)} gewinnt`;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="text-center">
        <p className="eyebrow">Geo Challenge · Endergebnis</p>
        <h1 className="h-title mt-2 flex items-center justify-center gap-3"><Trophy className="text-amber-200" /> {headline}</h1>
        {summary.forfeitedBy && <p className="mt-2 text-sm text-slate-400">{playerName(state, summary.forfeitedBy)} {summary.forfeitedBy === state.me ? 'hast' : 'hat'} das Spiel vorzeitig beendet.</p>}
      </header>
      <section className="grid gap-4 sm:grid-cols-2" aria-label="Gesamtwertung">
        {[me, opponent].filter((p): p is NonNullable<typeof p> => Boolean(p)).map((p) => (
          <div key={p.userId} className={`card space-y-2 p-5 ${summary.winner === p.userId ? 'border-emerald-300/30' : ''}`}>
            <div className="text-sm text-slate-400">{playerName(state, p.userId)}</div>
            <div className="font-display text-4xl font-semibold tabular-nums text-white">{formatPoints(p.points)}</div>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-slate-500">Gesamtdistanz</dt><dd className="text-white">{formatDistance(p.distanceKm)}</dd></div>
              <div><dt className="text-slate-500">Ohne Tipp</dt><dd className="text-white">{p.missedRounds}</dd></div>
              <div><dt className="text-slate-500">Gewonnen</dt><dd className="text-white">{p.roundsWon}</dd></div>
              <div><dt className="text-slate-500">Verloren</dt><dd className="text-white">{p.roundsLost}</dd></div>
              <div><dt className="text-slate-500">Unentschieden</dt><dd className="text-white">{p.roundsDrawn}</dd></div>
            </dl>
          </div>
        ))}
      </section>
      {state.results.length > 0 && result && mapResult && (
        <section className="card grid gap-0 overflow-hidden p-0 lg:grid-cols-[minmax(0,1fr)_22rem]" aria-label="Rundenübersicht">
          <div className="h-[22rem] lg:h-[28rem]"><GuessMap provider={state.game.provider} marker={null} result={mapResult} label={`Ergebnis von Runde ${result.roundNo}`} /></div>
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Runde auswählen">
              {state.results.map((r) => (
                <button key={r.roundNo} type="button" role="tab" aria-selected={r.roundNo === selected} className={`min-h-9 min-w-9 rounded-lg px-2 text-sm ${r.roundNo === selected ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:bg-white/[0.05]'}`} onClick={() => setSelected(r.roundNo)}>
                  {r.roundNo}
                </button>
              ))}
            </div>
            <RoundResultCard state={state} result={result} />
          </div>
        </section>
      )}
      <div className="flex justify-center gap-2">
        <Link to="/geo" className="btn btn-primary">Zur Geo Challenge</Link>
      </div>
    </div>
  );
}
