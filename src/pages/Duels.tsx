import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { COUNTRY_BY_ISO } from '../data/countries';
import { authErrorMessage } from '../lib/authErrors';
import { features } from '../lib/features';
import { normalize, suggest } from '../lib/match';
import { actOnDuel, answerDuel, createDuel, getDuel, listDuels } from '../services/duelService';
import type { DuelAction, DuelRegion, DuelState } from '../services/duelService';
import { listFriends } from '../services/friendsService';
import type { FriendProfile } from '../services/friendsService';

const REGIONS: { id: DuelRegion; label: string }[] = [
  { id: 'ALL', label: 'Alle Kontinente' }, { id: 'EU', label: 'Europa' },
  { id: 'AS', label: 'Asien' }, { id: 'AF', label: 'Afrika' },
  { id: 'AM', label: 'Amerika' }, { id: 'OC', label: 'Ozeanien' },
];

export default function Duels() {
  const { user, loading } = useAuth();
  if (loading) return <p role="status">Konto wird geladen …</p>;
  if (!features.friendsBackend) return <p role="status" className="card">Freundesduelle sind derzeit nicht verfügbar.</p>;
  if (!user || user.is_anonymous) return <div className="card space-y-4"><p>Für Duelle brauchst du ein reguläres Konto.</p><Link className="btn btn-primary" to="/auth">Anmelden oder registrieren</Link></div>;
  return <DuelContent key={user.id} userId={user.id} />;
}

function DuelContent({ userId }: { userId: string }) {
  const { duelId } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const [duel, setDuel] = useState<DuelState | null>(null);
  const [duels, setDuels] = useState<DuelState[]>([]);
  const [friends, setFriends] = useState<FriendProfile[]>([]);
  const [target, setTarget] = useState(search.get('friend') ?? '');
  const [duration, setDuration] = useState(60);
  const [region, setRegion] = useState<DuelRegion>('ALL');
  const [guess, setGuess] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const [serverOffset, setServerOffset] = useState(0);
  const operation = useRef(false);
  const generation = useRef(0);
  const lifetime = useRef<AbortController | null>(null);
  const [suppressedQuestion, setSuppressedQuestion] = useState<string | null>(null);
  const questionKey = duel?.flag ? `${duel.id}:${duel.question_index}:${duel.flag}` : null;

  useEffect(() => {
    setGuess('');
    setShowSuggestions(false);
    setHighlighted(-1);
  }, [questionKey]);

  const refresh = useCallback(async (signal: AbortSignal) => {
    const request = ++generation.current;
    try {
      if (duelId) {
        const next = await getDuel(userId, duelId, signal);
        if (signal.aborted || request !== generation.current) return;
        setDuel(next);
        setServerOffset(Date.parse(next.server_now) - Date.now());
      } else {
        const [nextDuels, nextFriends] = await Promise.all([listDuels(userId, signal), listFriends(userId, signal)]);
        if (signal.aborted || request !== generation.current) return;
        setDuels(nextDuels);
        setFriends(nextFriends.filter((item) => item.relationship === 'friends'));
      }
      setError(null);
    } catch (failure) {
      if (!signal.aborted && request === generation.current) setError(`Verbindung zum Duell: ${authErrorMessage(failure)}`);
    } finally {
      if (!signal.aborted && request === generation.current) setLoading(false);
    }
  }, [duelId, userId]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setDuel(null);
    setLoading(true);
    let polling = false;
    const pollOnce = () => {
      if (polling || operation.current) return;
      polling = true;
      void refresh(controller.signal).finally(() => { polling = false; });
    };
    pollOnce();
    const poll = window.setInterval(pollOnce, 2500);
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => {
      controller.abort();
      generation.current += 1;
      lifetime.current = null;
      window.clearInterval(poll);
      window.clearInterval(timer);
    };
  }, [refresh]);

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    const controller = lifetime.current;
    if (!controller || operation.current) return false;
    operation.current = true;
    generation.current += 1;
    setBusy(true);
    setError(null);
    try {
      await task(controller.signal);
      if (!controller.signal.aborted) await refresh(controller.signal);
      return !controller.signal.aborted;
    } catch (failure) {
      if (!controller.signal.aborted) {
        const message = authErrorMessage(failure);
        await refresh(controller.signal);
        if (!controller.signal.aborted) setError(message);
      }
      return false;
    } finally {
      operation.current = false;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function challenge(event: FormEvent) {
    event.preventDefault();
    if (!target) return;
    let id = '';
    void run(async (signal) => { id = await createDuel(userId, target, duration, region, signal); })
      .then((completed) => { if (completed) navigate(`/duels/${id}`); });
  }

  function action(value: DuelAction) {
    if (!duelId) return;
    void run((signal) => actOnDuel(userId, duelId, value, signal));
  }

  function submitAnswer(value: string) {
    if (!duelId || !duel?.flag || !value.trim() || operation.current) return;
    const input = normalize(value);
    setShowSuggestions(false);
    setHighlighted(-1);
    setSuppressedQuestion(questionKey);
    void run(async (signal) => {
      const correct = await answerDuel(userId, duelId, duel.question_index, input, signal);
      if (!signal.aborted) {
        setFeedback(correct ? 'Richtig!' : 'Leider falsch.');
        setGuess((current) => current === value ? '' : current);
      }
    });
  }

  function answer(event: FormEvent) {
    event.preventDefault();
    submitAnswer(highlighted >= 0 && suggestions[highlighted] ? suggestions[highlighted].de : guess);
  }

  const now = clock + serverOffset;
  const countdown = duel?.starts_at ? Math.max(0, Math.ceil((Date.parse(duel.starts_at) - now) / 1000)) : 0;
  const remaining = duel?.ends_at ? Math.max(0, Math.ceil((Date.parse(duel.ends_at) - now) / 1000)) : 0;
  const country = duel?.flag ? COUNTRY_BY_ISO[duel.flag] : undefined;
  const suggestions = showSuggestions && questionKey !== suppressedQuestion ? suggest(guess, 'de').filter((item) => !item.territory) : [];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="space-y-2">
        <Link to={duelId ? '/duels' : '/friends'} className="text-sm text-sky-200 hover:text-white">← {duelId ? 'Alle Duelle' : 'Freunde'}</Link>
        <h1 className="h-title">Freundesduelle</h1>
      </header>
      {error && <p role="alert" className="card border-rose-300/15 text-sm text-rose-200">{error}</p>}
      {loading && <p role="status" className="text-sm text-slate-400">Duell wird geladen …</p>}
      {!duelId && !loading && (
        <>
          <form onSubmit={challenge} className="card space-y-4">
            <h2 className="font-display text-lg font-semibold">Freund herausfordern</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-sm text-slate-300">Freund
                <select className="input w-full" value={target} onChange={(event) => setTarget(event.target.value)} required>
                  <option value="">Freund auswählen</option>
                  {friends.map((friend) => <option key={friend.user_id} value={friend.user_id}>{friend.username}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-sm text-slate-300">Spielzeit
                <select className="input w-full" value={duration} onChange={(event) => setDuration(Number(event.target.value))}>
                  {[30, 60, 90, 120].map((value) => <option key={value} value={value}>{value} Sekunden</option>)}
                </select>
              </label>
              <label className="space-y-1 text-sm text-slate-300">Kontinent
                <select className="input w-full" value={region} onChange={(event) => setRegion(event.target.value as DuelRegion)}>
                  {REGIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
            </div>
            <button type="submit" className="btn btn-primary w-full sm:w-auto" disabled={busy || !friends.some((friend) => friend.user_id === target)}>Herausfordern</button>
          </form>
          <section className="card space-y-3">
            <h2 className="font-display text-lg font-semibold">Einladungen und Duelle</h2>
            {duels.length === 0 && <p className="text-sm text-slate-400">Noch keine Duelle vorhanden.</p>}
            {duels.map((item) => (
              <Link key={item.id} to={`/duels/${item.id}`} className="flex min-h-12 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] p-3 hover:bg-white/[0.04]">
                <span>{item.opponent_name}</span>
                <span className="text-sm text-slate-400">{item.status === 'pending' ? item.is_challenger ? 'Einladung gesendet' : 'Einladung erhalten' : item.status === 'running' ? 'Duell läuft' : 'Duell beendet'} · {item.my_score}:{item.opponent_score}</span>
              </Link>
            ))}
          </section>
        </>
      )}
      {duel && (
        <section className="card space-y-5">
          <h2 className="font-display text-xl font-semibold">Duell gegen {duel.opponent_name}</h2>
          <p className="text-sm text-slate-400">{duel.duration} Sekunden · {REGIONS.find((item) => item.id === duel.region)?.label}</p>
          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="rounded-xl bg-white/[0.04] p-3">Du <strong className="block text-2xl">{duel.my_score}</strong></div>
            <div className="rounded-xl bg-white/[0.04] p-3">{duel.opponent_name}<strong className="block text-2xl">{duel.opponent_score}</strong></div>
          </div>
          {duel.status === 'pending' && (
            <div className="space-y-3">
              <p>{duel.is_challenger ? 'Warte auf die Antwort deines Freundes. Die Einladung läuft nach zwei Minuten ab.' : 'Du wurdest zu einem Duell eingeladen.'}</p>
              <div className="flex flex-wrap gap-2">
                {!duel.is_challenger && <button className="btn btn-primary" disabled={busy} onClick={() => action('accept')}>Annehmen</button>}
                <button className="btn btn-secondary" disabled={busy} onClick={() => action(duel.is_challenger ? 'cancel' : 'decline')}>{duel.is_challenger ? 'Zurückziehen' : 'Ablehnen'}</button>
              </div>
            </div>
          )}
          {duel.status === 'running' && (
            <div className="space-y-4">
              {countdown > 0 ? <p role="status" className="text-center text-xl">Start in {countdown} …</p> : (
                <>
                  <p role="status" className="text-center text-lg">Noch {remaining} Sekunden</p>
                  {country && remaining > 0 && (
                    <form onSubmit={answer} className="space-y-3">
                      <img src={country.flag} alt="Welche Flagge ist das?" className="mx-auto max-h-40 w-auto rounded-lg" />
                      <label htmlFor="duel-answer" className="sr-only">Land</label>
                      <input id="duel-answer" className="input w-full" value={guess}
                        onChange={(event) => { setGuess(event.target.value); setShowSuggestions(true); setHighlighted(-1); }}
                        onFocus={() => setShowSuggestions(true)}
                        onKeyDown={(event) => {
                          if (event.key === 'ArrowDown' && suggestions.length) {
                            event.preventDefault();
                            setHighlighted((index) => (index + 1) % suggestions.length);
                          } else if (event.key === 'ArrowUp' && suggestions.length) {
                            event.preventDefault();
                            setHighlighted((index) => index <= 0 ? suggestions.length - 1 : index - 1);
                          } else if (event.key === 'Escape') {
                            setShowSuggestions(false);
                            setHighlighted(-1);
                          }
                        }}
                        placeholder="Land eingeben" autoComplete="off" role="combobox"
                        aria-autocomplete="list" aria-expanded={suggestions.length > 0}
                        aria-controls="duel-suggestions"
                        aria-activedescendant={highlighted >= 0 && suggestions[highlighted] ? `duel-suggestion-${highlighted}` : undefined} />
                      {suggestions.length > 0 && (
                        <ul id="duel-suggestions" role="listbox" className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-ink-900">
                          {suggestions.map((item, index) => (
                            <li id={`duel-suggestion-${index}`} role="option" aria-selected={highlighted === index} key={item.iso}>
                              <button type="button" disabled={busy} className={`flex min-h-11 w-full items-center gap-2 px-3 text-left hover:bg-white/10 ${highlighted === index ? 'bg-white/10' : ''}`}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => { setGuess(item.de); submitAnswer(item.de); }}>
                                <img src={item.flag} alt="" className="h-5 w-7 object-cover" />{item.de}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <button type="submit" className="btn btn-primary w-full" disabled={busy || !guess.trim()}>Antworten</button>
                    </form>
                  )}
                  {feedback && <p role="status" className="text-center text-sm text-slate-300">{feedback}</p>}
                </>
              )}
              <button className="btn btn-secondary" disabled={busy} onClick={() => action('forfeit')}>Duell aufgeben</button>
            </div>
          )}
          {duel.status !== 'pending' && duel.status !== 'running' && (
            <p role="status" className="font-semibold">
              {duel.status === 'finished' ? duel.result === 'won' ? 'Du hast gewonnen!' : duel.result === 'lost' ? 'Du hast verloren.' : 'Unentschieden!'
                : duel.status === 'forfeited' ? duel.result === 'won' ? 'Dein Gegner hat aufgegeben.' : 'Du hast aufgegeben.'
                  : duel.status === 'declined' ? 'Die Einladung wurde abgelehnt.' : duel.status === 'expired' ? 'Die Einladung ist abgelaufen.' : 'Das Duell wurde abgebrochen.'}
            </p>
          )}
          {busy && <p role="status" className="text-sm text-slate-400">Wird verarbeitet …</p>}
          <p className="text-xs text-slate-400">Bei Verbindungsproblemen kannst du das Duell erneut öffnen. Die Zeit läuft serverseitig weiter.</p>
        </section>
      )}
    </div>
  );
}
