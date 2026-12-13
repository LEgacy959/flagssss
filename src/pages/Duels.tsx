import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Dices, Mail, Plus, Swords, Trophy, Users, X, Zap } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { COUNTRY_BY_ISO } from '../data/countries';
import { authErrorMessage } from '../lib/authErrors';
import { features } from '../lib/features';
import { DUEL_REGIONS, duelStats, duelTab, DuelTab, regionLabel } from '../lib/duelOverview';
import { ActionCard, DuelCard, StatCard } from '../components/duels/DuelOverviewParts';
import { normalize, suggest } from '../lib/match';
import { actOnDuel, answerDuel, createDuel, getDuel, listDuels } from '../services/duelService';
import type { DuelAction, DuelRegion, DuelState } from '../services/duelService';
import { listFriends } from '../services/friendsService';
import type { FriendProfile } from '../services/friendsService';

type ListTab = Exclude<DuelTab, 'active'>;

// A running duel is the one being played right now; it is shown as a resume banner, not as a tab.
const TABS: { id: ListTab; label: string; short: string; icon: typeof Mail }[] = [
  { id: 'invites', label: 'Einladungen', short: 'Einladungen', icon: Mail },
  { id: 'done', label: 'Abgeschlossen', short: 'Beendet', icon: CheckCircle2 },
];

const EMPTY: Record<ListTab, { title: string; text: string }> = {
  invites: { title: 'Keine offenen Einladungen', text: 'Hier erscheinen Einladungen, die du erhalten oder verschickt hast.' },
  done: { title: 'Noch keine abgeschlossenen Duelle', text: 'Beendete Duelle der letzten 24 Stunden werden hier angezeigt.' },
};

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
  const [tab, setTab] = useState<ListTab>('invites');
  const [formOpen, setFormOpen] = useState(search.has('friend'));
  const friendSelect = useRef<HTMLSelectElement>(null);
  const tabChosen = useRef(false);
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
        if (nextDuels[0]) setServerOffset(Date.parse(nextDuels[0].server_now) - Date.now());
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

  /** Invitation actions straight from the overview; an accepted duel opens right away. */
  function act(id: string, value: DuelAction, open = false) {
    void run((signal) => actOnDuel(userId, id, value, signal))
      .then((completed) => { if (completed && open) navigate(`/duels/${id}`); });
  }

  function openForm(friendId?: string) {
    if (friendId) setTarget(friendId);
    setFormOpen(true);
    window.setTimeout(() => friendSelect.current?.focus(), 0);
  }

  function randomDuel() {
    if (!friends.length) return;
    openForm(friends[Math.floor(Math.random() * friends.length)].user_id);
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
  const stats = useMemo(() => duelStats(duels), [duels]);
  const counts = useMemo(() => {
    const result: Record<DuelTab, number> = { active: 0, invites: 0, done: 0 };
    for (const item of duels) result[duelTab(item)] += 1;
    return result;
  }, [duels]);
  const visible = duels.filter((item) => duelTab(item) === tab);
  const playing = duels.filter((item) => duelTab(item) === 'active');

  useEffect(() => {
    // Open the most relevant tab once after the first load; afterwards the player decides.
    if (loading || duelId || tabChosen.current) return;
    tabChosen.current = true;
    if (!counts.invites && counts.done) setTab('done');
  }, [loading, duelId, counts]);

  const suggestions = showSuggestions && questionKey !== suppressedQuestion ? suggest(guess, 'de').filter((item) => !item.territory) : [];

  return (
    <div className={`mx-auto space-y-5 ${duelId ? 'max-w-4xl' : 'max-w-6xl space-y-6'}`}>
      {duelId && (
        <>
          <header className="space-y-2">
            <Link to="/duels" className="text-sm text-duelalt-200 hover:text-white">← Alle Duelle</Link>
            <h1 className="h-title">Freundesduelle</h1>
          </header>
          {error && <p role="alert" className="card border-rose-300/15 text-sm text-rose-200">{error}</p>}
          {loading && <p role="status" className="text-sm text-slate-400">Duell wird geladen …</p>}
        </>
      )}
      {!duelId && (
        <>
          <header className="duel-hero relative isolate overflow-hidden rounded-3xl border border-white/[0.06] bg-ink-950/40 px-5 py-7 sm:px-8 sm:py-9">
            <div aria-hidden="true" className="duel-hero-globe absolute -right-24 -top-40 -z-10 h-96 w-96 rounded-full border border-duel-300/20 bg-[radial-gradient(circle_at_40%_30%,rgb(var(--duel-glow)_/_0.35),rgb(var(--ink-900)_/_0.6)_45%,transparent_70%)] shadow-[0_0_80px_10px_rgb(var(--duel-glow)_/_0.25)] sm:-right-10" />
            <div aria-hidden="true" className="absolute -right-24 -top-40 -z-10 h-96 w-96 rounded-full bg-[repeating-linear-gradient(90deg,transparent_0_22px,rgb(var(--duel-glow)_/_0.07)_22px_23px)] sm:-right-10" />
            <div className="flex items-start gap-4">
              <span aria-hidden="true" className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-duel-400/30 to-duelend/10 text-duel-100 shadow-[0_0_30px_-8px_rgb(var(--duel-glow)_/_0.9)] sm:h-16 sm:w-16">
                <Swords size={30} />
              </span>
              <div className="min-w-0">
                <Link to="/friends" className="text-xs font-semibold uppercase tracking-[0.16em] text-duel-200/80 hover:text-white">← Freunde</Link>
                <h1 className="duel-title font-display text-3xl font-bold tracking-tight text-white sm:text-5xl">Freundesduelle</h1>
                <p className="mt-2 max-w-xl text-sm text-slate-300 sm:text-base">Tritt gegen deine Freunde an und zeig, wer die meisten Flaggen kennt!</p>
              </div>
            </div>
          </header>

          {error && <p role="alert" className="card border-rose-300/15 text-sm text-rose-200">{error}</p>}

          <section aria-label="Duellbilanz" className="grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto] lg:items-stretch">
            <StatCard icon={<Trophy size={22} />} value={stats.played} label="Duelle gespielt" accent="bg-duel-500/20 text-duel-200" />
            <StatCard icon={<Trophy size={22} />} value={stats.wins} label="Siege" accent="bg-emerald-500/15 text-emerald-300" />
            <StatCard icon={<Trophy size={22} />} value={stats.losses} label="Niederlagen" accent="bg-rose-500/15 text-rose-300" />
            <button
              type="button"
              aria-expanded={formOpen}
              aria-controls="new-duel"
              onClick={() => openForm()}
              className="duel-cta inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl border border-duel-300/40 bg-gradient-to-r from-duel-600 to-duelend px-6 font-display text-lg font-bold text-white shadow-[0_0_32px_-8px_rgb(var(--duel-glow)_/_0.9)] transition hover:from-duel-500 hover:to-duelend/85 col-span-3 lg:col-span-1"
            >
              <Plus size={22} /> Neues Duell starten
            </button>
          </section>
          <p className="-mt-3 text-xs text-slate-500">Bilanz aus deinen laufenden Duellen und denen der letzten 24 Stunden.</p>

          {formOpen && (
            <form id="new-duel" onSubmit={challenge} className="duel-surface space-y-4 rounded-2xl border border-duel-300/25 bg-ink-900/80 p-5 shadow-[0_0_40px_-16px_rgb(var(--duel-glow)_/_0.8)]">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-lg font-semibold text-white">Freund herausfordern</h2>
                <button type="button" className="grid h-10 w-10 place-items-center rounded-xl text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Neues Duell schließen" onClick={() => setFormOpen(false)}><X size={18} /></button>
              </div>
              {!loading && friends.length === 0 ? (
                <p className="text-sm text-slate-300">Du hast noch keine Freunde für ein Duell. <Link to="/friends" className="font-semibold text-duel-200 underline-offset-2 hover:underline">Freunde hinzufügen</Link></p>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="space-y-1 text-sm text-slate-300">Freund
                      <select ref={friendSelect} className="input w-full" value={target} onChange={(event) => setTarget(event.target.value)} required>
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
                        {DUEL_REGIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                      </select>
                    </label>
                  </div>
                  <button type="submit" className="duel-cta inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-duel-600 to-duelend px-5 font-semibold text-white transition hover:from-duel-500 hover:to-duelend/85 disabled:opacity-50 sm:w-auto" disabled={busy || !friends.some((friend) => friend.user_id === target)}>
                    <Swords size={17} /> Herausfordern
                  </button>
                </>
              )}
            </form>
          )}

          {playing.length > 0 && (
            <section aria-labelledby="duel-playing-title" className="space-y-3">
              <h2 id="duel-playing-title" className="duel-title flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-duel-200">
                <Zap size={16} aria-hidden="true" /> Dein laufendes Duell
              </h2>
              {playing.map((item) => (
                <DuelCard
                  key={item.id}
                  duel={item}
                  friend={friends.find((friend) => friend.user_id === item.opponent_id)}
                  now={now}
                  busy={busy}
                  onAccept={() => act(item.id, 'accept', true)}
                  onDecline={() => act(item.id, 'decline')}
                  onCancel={() => act(item.id, 'cancel')}
                />
              ))}
            </section>
          )}

          <section aria-label="Deine Duelle" className="space-y-4">
            <div role="tablist" aria-label="Duelle filtern" className="flex gap-1 border-b border-duel-300/15">
              {TABS.map((item) => {
                const selected = tab === item.id;
                return (
                  <button
                    key={item.id}
                    id={`duel-tab-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls="duel-tabpanel"
                    tabIndex={selected ? 0 : -1}
                    onClick={() => setTab(item.id)}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
                      event.preventDefault();
                      const index = TABS.findIndex((entry) => entry.id === tab);
                      const next = TABS[(index + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
                      setTab(next.id);
                      document.getElementById(`duel-tab-${next.id}`)?.focus();
                    }}
                    className={`duel-tab -mb-px flex min-h-11 min-w-0 flex-1 items-center whitespace-nowrap justify-center gap-1.5 rounded-t-xl border-b-2 px-1.5 py-3 text-xs font-semibold transition sm:flex-none sm:gap-2 sm:px-4 sm:text-base ${
                      selected ? 'border-duel-400 bg-duel-500/15 text-white' : 'border-transparent text-slate-400 hover:bg-white/[0.03] hover:text-slate-100'
                    }`}
                  >
                    <item.icon size={17} aria-hidden="true" className="hidden shrink-0 sm:block" />
                    <span className="sm:hidden">{item.short}</span><span className="hidden sm:inline">{item.label}</span>
                    <span className={`grid min-w-6 place-items-center rounded-full px-1.5 text-xs ${selected ? 'bg-duel-400/30 text-white' : 'bg-white/10 text-slate-300'}`}>{counts[item.id]}</span>
                  </button>
                );
              })}
            </div>
            <div id="duel-tabpanel" role="tabpanel" aria-labelledby={`duel-tab-${tab}`} className="space-y-3">
              {loading ? (
                <p role="status" className="space-y-3">
                  <span className="sr-only">Duelle werden geladen …</span>
                  {[0, 1].map((item) => <span key={item} aria-hidden="true" className="skeleton block h-24 rounded-2xl" />)}
                </p>
              ) : visible.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/10 px-5 py-10 text-center">
                  <p className="font-display text-lg font-semibold text-white">{EMPTY[tab].title}</p>
                  <p className="mt-1 text-sm text-slate-400">{EMPTY[tab].text}</p>
                </div>
              ) : (
                visible.map((item) => (
                  <DuelCard
                    key={item.id}
                    duel={item}
                    friend={friends.find((friend) => friend.user_id === item.opponent_id)}
                    now={now}
                    busy={busy}
                    onAccept={() => act(item.id, 'accept', true)}
                    onDecline={() => act(item.id, 'decline')}
                    onCancel={() => act(item.id, 'cancel')}
                  />
                ))
              )}
            </div>
          </section>

          <section aria-label="Weitere Aktionen" className="grid gap-4 md:grid-cols-2">
            <ActionCard icon={<Users size={30} />} title="Freund einladen" text="Füge Freunde hinzu und fordere sie direkt zu einem Duell heraus." tone="violet">
              <Link to="/friends" aria-label="Freund einladen" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-duel-300/50 text-duel-100 transition after:absolute after:inset-0 group-hover:bg-duel-500/30">
                <ArrowRight size={20} />
              </Link>
            </ActionCard>
            <ActionCard icon={<Dices size={30} />} title="Zufallsduell" text={friends.length ? 'Wähle einen zufälligen Freund für ein schnelles Duell.' : 'Sobald du Freunde hast, wählen wir einen zufällig aus.'} tone="blue">
              <button type="button" aria-label="Zufallsduell vorbereiten" disabled={loading || friends.length === 0} onClick={randomDuel} className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-duelalt-300/50 text-duelalt-100 transition after:absolute after:inset-0 group-hover:bg-duelalt-500/30 disabled:opacity-40">
                <ArrowRight size={20} />
              </button>
            </ActionCard>
          </section>
        </>
      )}
      {duel && (
        <section className="card space-y-5">
          <h2 className="font-display text-xl font-semibold">Duell gegen {duel.opponent_name}</h2>
          <p className="text-sm text-slate-400">{duel.duration} Sekunden · {regionLabel(duel.region)}</p>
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
                                {item.de}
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
