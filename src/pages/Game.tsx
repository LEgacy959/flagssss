import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Flame, Heart, Home, Lightbulb, LogOut, RotateCcw, SkipForward, Timer, Trophy, X, Zap } from 'lucide-react';
import { CONTINENTS, Country } from '../data/countries';
import { FlagImage, FlagThumb } from '../components/FlagImage';
import { Progress } from '../components/ui';
import {
  buildFixedQuestions,
  canAdvanceQuestion,
  canSubmitAnswer,
  GameConfig,
  isTimeExpired,
  modeLabel,
  Question,
  QuestionStream,
  modeKey,
  rulesFor,
  scoreFor,
  shouldFinishRound,
} from '../lib/game';
import { isCorrect, suggest } from '../lib/match';
import { play } from '../lib/sound';
import { utcDayKey } from '../lib/storage';
import { useAuth } from '../context/AuthContext';
import { authErrorMessage } from '../lib/authErrors';
import { markOnlineQuestionReady, OnlineRunTicket, startOnlineRun, submitOnlineAnswer, submitOnlineRun, useOnlineHint } from '../services/onlineRunService';
import type { OnlineAnswerResult } from '../services/onlineRunService';
import { AnswerLog, RunResult, useStore } from '../store/StoreContext';

type Phase = 'ask' | 'feedback' | 'done';

interface Feedback {
  correct: boolean;
  skipped: boolean;
  gained: number;
  country: Country;
  guess: string;
}

type CloudLaunch =
  | { runId: number; status: 'starting' }
  | { runId: number; status: 'failed'; message: string }
  | { runId: number; status: 'ready'; ticket: OnlineRunTicket };

export default function Game() {
  const location = useLocation();
  const { settings } = useStore();
  const { user, enabled, loading: authLoading } = useAuth();
  const [runId, setRunId] = useState(0);
  const [cloudLaunch, setCloudLaunch] = useState<CloudLaunch | null>(null);
  const config = useMemo<GameConfig>(() => {
    const given = (location.state as { config?: GameConfig } | null)?.config;
    const base: GameConfig = given ?? {
      mode: 'world',
      difficulty: settings.difficulty,
      includeTerritories: settings.includeTerritories,
    };
    return base.mode === 'daily' && !base.daily ? { ...base, daily: utcDayKey() } : base;
    // Konfiguration wird beim Mount eingefroren
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!enabled || !user || config.fixedIsos) {
      setCloudLaunch(null);
      return;
    }

    let active = true;
    setCloudLaunch({ runId, status: 'starting' });
    try {
      void startOnlineRun(config, crypto.randomUUID())
        .then((ticket) => {
          if (active) setCloudLaunch({ runId, status: 'ready', ticket });
        })
        .catch((error: unknown) => {
          if (active) setCloudLaunch({ runId, status: 'failed', message: authErrorMessage(error) });
        });
    } catch (error) {
      setCloudLaunch({ runId, status: 'failed', message: authErrorMessage(error) });
    }
    return () => {
      active = false;
    };
  }, [authLoading, config, enabled, runId, user]);

  const currentLaunch = cloudLaunch?.runId === runId ? cloudLaunch : null;
  if (authLoading) return <div role="status" className="card mx-auto max-w-xl p-8 text-center text-sm text-slate-400">Konto wird geladen …</div>;
  if (enabled && user && !config.fixedIsos && (!currentLaunch || currentLaunch.status === 'starting')) {
    return <div role="status" className="card mx-auto max-w-xl p-8 text-center"><div className="font-display text-lg font-semibold text-white">Online-Runde wird vorbereitet …</div><p className="mt-2 text-sm text-slate-400">Die Fragen werden für eine faire, serverseitig geprüfte Wertung erstellt.</p></div>;
  }
  const ticket = currentLaunch?.status === 'ready' ? currentLaunch.ticket : undefined;
  const cloudError = currentLaunch?.status === 'failed' ? currentLaunch.message : undefined;
  return <Run key={runId} config={ticket?.config ?? config} remoteTicket={ticket} cloudError={cloudError} onRestart={() => setRunId((n) => n + 1)} />;
}

function Run({ config, remoteTicket, cloudError, onRestart }: { config: GameConfig; remoteTicket?: OnlineRunTicket; cloudError?: string; onRestart: () => void }) {
  const navigate = useNavigate();
  const { settings, recordRun, store } = useStore();
  const rules = useMemo(() => rulesFor(config), [config]);
  const [, force] = useReducer((x: number) => x + 1, 0);

  const fixedRef = useRef<Question[] | null>(null);
  const streamRef = useRef<QuestionStream | null>(null);
  const fallbackQuestionsRef = useRef<Question[] | null>(null);
  const fallbackStreamRef = useRef<QuestionStream | null>(null);
  if (fixedRef.current === null && streamRef.current === null) {
    if (remoteTicket) {
      fixedRef.current = [remoteTicket.question];
      if (rules.maxQuestions !== null) fallbackQuestionsRef.current = buildFixedQuestions(config, rules);
      else fallbackStreamRef.current = new QuestionStream(config, rules);
    }
    else if (rules.maxQuestions !== null) fixedRef.current = buildFixedQuestions(config, rules);
    else streamRef.current = new QuestionStream(config, rules);
  }
  const total = remoteTicket ? remoteTicket.questionCount : rules.maxQuestions !== null ? fixedRef.current?.length ?? rules.maxQuestions : null;

  const getQuestion = (index: number, level: number): Question | null =>
    fixedRef.current ? fixedRef.current[index] ?? null : streamRef.current!.next(level);

  // Veränderlicher Spielzustand in einer Ref: keine veralteten Closures in Timern/Handlern
  const g = useRef({
    phase: 'ask' as Phase,
    index: 0,
    question: null as Question | null,
    score: 0,
    combo: 0,
    bestCombo: 0,
    lives: rules.lives,
    hintsUsed: 0,
    qStart: Date.now(),
    startedAt: Date.now(),
    endAt: rules.timeLimit ? Date.now() + rules.timeLimit * 1000 : 0,
    answers: [] as AnswerLog[],
    locked: false,
    finished: false,
    feedback: null as Feedback | null,
    result: null as RunResult | null,
    cloudStatus: (remoteTicket ? 'active' : cloudError ? 'failed' : 'idle') as 'idle' | 'active' | 'pending' | 'verified' | 'failed',
    cloudError: cloudError ?? null as string | null,
    verifiedScore: null as number | null,
    finishAfterAnswer: false,
    cloudRetryable: false,
    advancing: false,
  });
  const getFallbackQuestion = (index: number, level: number): Question | null => {
    const seen = new Set(g.current.answers.map((answer) => answer.iso));
    if (fallbackQuestionsRef.current) {
      for (let candidate = index; candidate < fallbackQuestionsRef.current.length; candidate++) {
        const question = fallbackQuestionsRef.current[candidate];
        if (!seen.has(question.country.iso)) return question;
      }
      return null;
    }
    let question = fallbackStreamRef.current?.next(level) ?? null;
    while (question && seen.has(question.country.iso)) {
      question = fallbackStreamRef.current?.next(level) ?? null;
    }
    return question;
  };
  if (g.current.question === null) {
    g.current.question = getQuestion(0, 1);
    g.current.qStart = Date.now();
  }

  const latest = useRef({ recordRun, sound: settings.sound });
  latest.current = { recordRun, sound: settings.sound };
  const timeoutRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hintRequestRef = useRef<Promise<void> | null>(null);

  const [input, setInput] = useState('');
  const [hl, setHl] = useState(-1);

  const clearTimer = () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };

  const finalizeCloudRun = () => {
    const s = g.current;
    if (!remoteTicket || s.cloudStatus !== 'active') return;
    s.cloudStatus = 'pending';
    s.cloudError = null;
    force();
    void submitOnlineRun(remoteTicket.sessionId)
      .then((verifiedScore) => {
        s.cloudStatus = 'verified';
        s.cloudRetryable = false;
        s.verifiedScore = verifiedScore;
        force();
      })
      .catch((error: unknown) => {
        s.cloudStatus = 'failed';
        s.cloudRetryable = true;
        s.cloudError = authErrorMessage(error);
        force();
      });
  };

  const finish = () => {
    const s = g.current;
    if (s.finished) return;
    s.finished = true;
    s.locked = true;
    clearTimer();
    s.phase = 'done';
    if (s.answers.length > 0) {
      s.result = latest.current.recordRun({ config, score: s.score, answers: [...s.answers], bestCombo: s.bestCombo });
      finalizeCloudRun();
      play(s.result.leveledUp ? 'levelup' : 'gameover', latest.current.sound);
    } else {
      play('gameover', latest.current.sound);
    }
    force();
  };

  const nextQuestion = () => {
    const s = g.current;
    if (!canAdvanceQuestion(s) || s.advancing) return;
    clearTimer();
    const nextIndex = s.index + 1;
    if (
      shouldFinishRound({
        nextIndex,
        total,
        lives: s.lives,
        timeLimit: rules.timeLimit,
        endAt: s.endAt,
        now: Date.now(),
      })
    ) {
      finish();
      return;
    }
    const level = 1 + Math.floor(s.answers.length / 4);
    const advance = (nextQuestion: Question) => {
      if (s.finished) return;
      s.index = nextIndex;
      s.question = nextQuestion;
      s.hintsUsed = 0;
      s.feedback = null;
      s.phase = 'ask';
      s.locked = false;
      s.finishAfterAnswer = false;
      s.advancing = false;
      hintRequestRef.current = null;
      s.qStart = Date.now();
      setInput('');
      setHl(-1);
      force();
    };

    if (remoteTicket && s.cloudStatus === 'active') {
      s.advancing = true;
      force();
      void markOnlineQuestionReady(remoteTicket.sessionId, nextIndex)
        .then((serverQuestion) => {
          if (s.finished) return;
          fixedRef.current = [...(fixedRef.current ?? []), serverQuestion];
          advance(serverQuestion);
        })
        .catch((error: unknown) => {
          s.cloudStatus = 'failed';
          s.cloudRetryable = false;
          s.cloudError = authErrorMessage(error);
          const fallbackQuestion = getFallbackQuestion(nextIndex, level);
          if (!fallbackQuestion) {
            finish();
            return;
          }
          fixedRef.current = [...(fixedRef.current ?? []), fallbackQuestion];
          advance(fallbackQuestion);
        });
      return;
    }
    const q = remoteTicket ? getFallbackQuestion(nextIndex, level) : getQuestion(nextIndex, level);
    if (!q) {
      finish();
      return;
    }
    if (remoteTicket) fixedRef.current = [...(fixedRef.current ?? []), q];
    advance(q);
  };

  const submit = async (guess: string | null, picked?: Country, pickedType: 'text' | 'choice' = 'choice') => {
    const s = g.current;
    if (!canSubmitAnswer(s) || !s.question) return;
    if (isTimeExpired(rules.timeLimit, s.endAt, Date.now())) {
      finish();
      return;
    }
    const country = s.question.country;
    const skipped = guess === null && !picked;
    if (!skipped && !picked && !guess!.trim()) return;
    const seconds = Math.max(0, (Date.now() - s.qStart) / 1000);
    const localCorrect = picked ? picked.iso === country.iso : !skipped && isCorrect(guess!, country, rules.exact);
    const localGained = localCorrect
      ? scoreFor({
        difficulty: config.difficulty,
        combo: s.combo,
        seconds,
        hintsUsed: s.hintsUsed,
        choices: !!s.question.options,
      })
      : 0;
    const guessType = skipped ? 'skip' : picked ? pickedType : 'text';
    const submittedGuess = picked
      ? pickedType === 'choice'
        ? picked.iso
        : settings.lang === 'de' ? picked.de : picked.en
      : skipped ? null : guess;
    s.locked = true;
    let onlineResult: OnlineAnswerResult | null = null;
    if (remoteTicket && s.cloudStatus === 'active') {
      try {
        if (hintRequestRef.current) await hintRequestRef.current;
        if (s.cloudStatus === 'active') {
          onlineResult = await submitOnlineAnswer(remoteTicket.sessionId, s.answers.length, guessType, submittedGuess);
          if (onlineResult.index !== s.answers.length) throw new Error('Der Server hat die Antwort einer falschen Frage zugeordnet.');
        }
      } catch (error) {
        s.cloudStatus = 'failed';
        s.cloudRetryable = false;
        s.cloudError = authErrorMessage(error);
      }
    }
    if (s.finished) return;

    const ok = onlineResult?.correct ?? localCorrect;
    const gained = onlineResult?.gained ?? localGained;
    if (onlineResult) {
      s.score = onlineResult.score;
      s.combo = onlineResult.combo;
      s.bestCombo = onlineResult.bestCombo;
    } else if (ok) {
      s.score += gained;
      s.combo += 1;
      s.bestCombo = Math.max(s.bestCombo, s.combo);
    } else {
      s.combo = 0;
    }
    if (!ok && Number.isFinite(s.lives)) s.lives -= 1;
    if (ok) play(s.combo > 0 && s.combo % 5 === 0 ? 'combo' : 'correct', latest.current.sound, s.combo);
    else play('wrong', latest.current.sound);

    s.answers.push({ iso: country.iso, correct: ok, time: seconds, guess: submittedGuess, guessType, hintsUsed: s.hintsUsed });
    s.feedback = {
      correct: ok,
      skipped,
      gained,
      country,
      guess: picked ? (settings.lang === 'de' ? picked.de : picked.en) : guess ?? '',
    };
    s.phase = 'feedback';
    s.locked = false;
    clearTimer();
    if (s.finishAfterAnswer) {
      s.finishAfterAnswer = false;
      finish();
      return;
    }
    timeoutRef.current = window.setTimeout(nextQuestion, ok ? 900 : 2000);
    force();
  };

  const submitRef = useRef(submit);
  submitRef.current = submit;
  const finishRef = useRef(finish);
  finishRef.current = finish;

  // Ein Intervall für Gesamt- und Fragenzeit; liest nur Refs
  useEffect(() => {
    if (rules.timeLimit === null && rules.perQuestionTime === null) return;
    const id = window.setInterval(() => {
      const s = g.current;
      if (s.finished) return;
      if (isTimeExpired(rules.timeLimit, s.endAt, Date.now())) {
        if (s.phase === 'ask' && s.locked) {
          s.finishAfterAnswer = true;
          return;
        }
        finishRef.current();
        return;
      }
      if (rules.perQuestionTime !== null && s.phase === 'ask' && Date.now() - s.qStart >= rules.perQuestionTime * 1000) {
        submitRef.current(null);
        return;
      }
      force();
    }, 250);
    return () => window.clearInterval(id);
  }, [rules.timeLimit, rules.perQuestionTime]);

  useEffect(() => () => clearTimer(), []);

  const s = g.current;
  const q = s.question;
  const options = q?.options;

  useEffect(() => {
    if (s.phase === 'ask' && !options) inputRef.current?.focus();
  }, [s.index, s.phase, options]);

  // Tasten 1–4 für Multiple Choice, Enter für „Weiter“
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = g.current;
      if (st.finished) return;
      if (st.phase === 'feedback' && e.key === 'Enter') {
        e.preventDefault();
        nextRef.current();
      } else if (st.phase === 'ask' && st.question?.options && /^[1-4]$/.test(e.key)) {
        const opt = st.question.options[Number(e.key) - 1];
        if (opt) submitRef.current(null, opt);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const nextRef = useRef(nextQuestion);
  nextRef.current = nextQuestion;

  if (!q) {
    return (
      <div className="card mx-auto flex max-w-xl flex-col items-center gap-3 py-10 text-center">
        <h1 className="font-display text-xl font-bold text-white">Keine Flaggen verfügbar</h1>
        <p className="text-sm text-slate-400">Für diese Auswahl konnten keine gültigen Fragen erstellt werden. Bitte wähle einen anderen Modus.</p>
        <button className="btn-primary mt-2" onClick={() => navigate('/play')}>
          <Home size={16} /> Zur Modusauswahl
        </button>
      </div>
    );
  }

  const suggestions = !options && s.phase === 'ask' ? suggest(input, settings.lang) : [];
  const hintsLeft = rules.hints - s.hintsUsed;
  const country = q.country;
  const name = settings.lang === 'de' ? country.de : country.en;
  const correctCount = s.answers.filter((answer) => answer.correct).length;
  const accuracy = s.answers.length ? Math.round((correctCount / s.answers.length) * 100) : 0;
  const elapsed = Math.max(0, Math.round((Date.now() - g.current.startedAt) / 1000));
  const durationLabel = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
  const personalBest = Math.max(store.profile.bests[modeKey(config)] ?? 0, s.score);
  const hintLines: string[] = [];
  if (s.hintsUsed >= 1) {
    const c = CONTINENTS.find((x) => x.id === country.continent);
    hintLines.push(`Kontinent: ${settings.lang === 'de' ? c?.de : c?.en}`);
  }
  if (s.hintsUsed >= 2) hintLines.push(`Anfangsbuchstabe: ${name[0]} · ${name.length} Zeichen`);
  if (s.hintsUsed >= 3) hintLines.push(`Name: ${name.slice(0, Math.ceil(name.length / 2))}…`);

  const remaining = rules.timeLimit !== null ? Math.max(0, Math.ceil((s.endAt - Date.now()) / 1000)) : null;
  const perQ =
    rules.perQuestionTime !== null && s.phase === 'ask'
      ? Math.max(0, Math.ceil(rules.perQuestionTime - (Date.now() - s.qStart) / 1000))
      : null;
  const progress =
    remaining !== null && rules.timeLimit ? remaining / rules.timeLimit : total ? (s.index + (s.phase === 'feedback' ? 1 : 0)) / total : 0;

  const onEnter = () => {
    if (hl >= 0 && suggestions[hl]) submit(null, suggestions[hl], 'text');
    else submit(input);
  };

  const useHint = () => {
    const state = g.current;
    if (!canSubmitAnswer(state) || state.hintsUsed >= rules.hints) return;
    const questionIndex = state.index;
    state.hintsUsed += 1;
    play('click', settings.sound);
    if (remoteTicket && state.cloudStatus === 'active') {
      const previous = hintRequestRef.current ?? Promise.resolve();
      hintRequestRef.current = previous.then(async () => {
        if (state.cloudStatus !== 'active') return;
        try {
          const serverHintCount = await useOnlineHint(remoteTicket.sessionId, questionIndex, rules.hints);
          if (!state.finished && state.index === questionIndex && state.phase === 'ask') {
            state.hintsUsed = serverHintCount;
            force();
          }
        } catch (error) {
          state.cloudStatus = 'failed';
          state.cloudRetryable = false;
          state.cloudError = authErrorMessage(error);
          force();
        }
      });
    }
    force();
  };

  const retryCloudFinalization = () => {
    if (!remoteTicket || g.current.cloudStatus !== 'failed' || !g.current.cloudRetryable) return;
    g.current.cloudStatus = 'active';
    finalizeCloudRun();
  };

  const quit = () => {
    if (s.locked && s.phase === 'ask') {
      s.finishAfterAnswer = true;
      return;
    }
    if (s.answers.length > 0) finish();
    else navigate('/play');
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 sm:gap-5">
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-ink-800/55 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">Aktuelle Runde</div>
          <div className="truncate font-display text-lg font-semibold text-white">{modeLabel(config)}</div>
          <div className="mt-0.5 text-xs text-slate-400">
            {total ? `Frage ${Math.min(s.index + 1, total)} / ${total}` : `Frage ${s.index + 1}`}
            {rules.levels && ` · Level ${1 + Math.floor(s.answers.length / 4)}`}
          </div>
        </div>
        <button onClick={quit} disabled={s.locked} className="btn-ghost shrink-0 text-sm disabled:opacity-40" aria-label="Spiel beenden">
          <LogOut size={16} /> Beenden
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <span className="chip min-h-12 justify-start rounded-xl px-3 sm:px-4" title="Punkte">
          <Trophy size={16} className="text-sky-200" /> <span className="text-slate-400">Punkte</span><strong className="ml-auto tabular-nums text-white">{s.score.toLocaleString('de-DE')}</strong>
        </span>
        <span className={`chip min-h-12 justify-start rounded-xl px-3 sm:px-4 ${s.combo >= 3 ? 'text-orange-200' : ''}`} title="Combo">
          <Flame size={16} /> <span className="text-slate-400">Combo</span><strong className="ml-auto tabular-nums text-white">x{s.combo}</strong>
        </span>
        {Number.isFinite(s.lives) && (
          <span className="chip min-h-12 justify-start rounded-xl px-3 sm:px-4 text-rose-200" title="Leben">
            {Array.from({ length: Math.max(0, s.lives) }, (_, i) => (
              <Heart key={i} size={14} fill="currentColor" />
            ))}
            {s.lives <= 0 && <Heart size={14} />}
            <span className="ml-auto text-xs text-slate-400">Leben</span>
          </span>
        )}
        {remaining !== null && (
          <span className={`chip min-h-12 justify-start rounded-xl px-3 sm:px-4 ${remaining <= 10 ? 'border-rose-300/20 text-rose-200' : ''}`} title="Restzeit">
            <Timer size={16} /> <span className="text-slate-400">Zeit</span><strong className="ml-auto tabular-nums text-white">{remaining}s</strong>
          </span>
        )}
        {perQ !== null && (
          <span className="chip min-h-12 justify-start rounded-xl px-3 sm:px-4" title="Fragenzeit">
            <Zap size={16} /> <span className="text-slate-400">Frage</span><strong className="ml-auto tabular-nums text-white">{perQ}s</strong>
          </span>
        )}
      </div>
      <div className="space-y-2 px-1">
        <div className="flex justify-between text-[11px] font-medium text-slate-500">
          <span>Fortschritt</span>
          <span>{total ? `${Math.min(s.index + (s.phase === 'feedback' ? 1 : 0), total)} / ${total}` : 'Endlos'}</span>
        </div>
        <Progress value={progress} />
      </div>

      <div className="card relative flex flex-col items-center gap-5 overflow-visible border-white/[0.09] bg-ink-800/85 p-4 sm:gap-6 sm:p-7">
        <div className="w-full text-center">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">Erkenne die Flagge</div>
          <h1 className="mt-1 font-display text-xl font-semibold text-white sm:text-2xl">Welches Land ist gesucht?</h1>
          {s.locked && <p role="status" className="mt-2 text-xs text-sky-200">Antwort wird geprüft …</p>}
        </div>
        <div className="flex min-h-52 w-full items-center justify-center rounded-xl border border-white/[0.055] bg-ink-950/45 p-4 sm:min-h-72 sm:p-8">
          <FlagImage country={country} hidden className="h-40 w-full sm:h-64" />
        </div>

        {hintLines.length > 0 && (
          <div className="flex w-full flex-wrap justify-center gap-2 text-sm text-amber-100" aria-label="Hinweise">
            {hintLines.map((h) => (
              <span key={h} className="rounded-full border border-amber-200/10 bg-amber-100/[0.04] px-3 py-1.5">💡 {h}</span>
            ))}
          </div>
        )}

        <AnimatePresence mode="wait">
          {s.phase === 'feedback' && s.feedback ? (
            <motion.div
              key="fb"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className={`w-full rounded-xl border p-4 text-center ${
                s.feedback.correct ? 'border-emerald-400/40 bg-emerald-500/10' : 'border-rose-400/40 bg-rose-500/10'
              }`}
              role="status"
            >
              <div className={`flex items-center justify-center gap-2 font-display text-xl font-bold ${s.feedback.correct ? 'text-emerald-300' : 'text-rose-300'}`}>
                {s.feedback.correct ? <Check size={22} /> : <X size={22} />}
                {s.feedback.correct ? `Richtig! +${s.feedback.gained}` : s.feedback.skipped ? 'Übersprungen' : 'Leider falsch'}
              </div>
              <div className="mt-1 text-white">
                {s.feedback.correct ? name : `Richtig wäre: ${name}`}
                {!s.feedback.correct && !s.feedback.skipped && s.feedback.guess && (
                  <span className="text-slate-400"> (deine Antwort: {s.feedback.guess})</span>
                )}
              </div>
              {!s.finished && (
                <button onClick={nextQuestion} disabled={s.advancing} className="btn-primary mt-3 disabled:opacity-50">
                  {s.advancing ? 'Frage wird geladen …' : 'Weiter ↵'}
                </button>
              )}
            </motion.div>
          ) : (
            <motion.div key="ask" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="w-full">
              {options ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {options.map((o, i) => (
                    <button key={o.iso} onClick={() => submit(null, o)} className="btn-ghost justify-start text-left">
                      <span className="mr-2 text-slate-500">{i + 1}</span>
                      {settings.lang === 'de' ? o.de : o.en}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="relative">
                  <input
                    ref={inputRef}
                    className="input w-full"
                    value={input}
                    placeholder="Welches Land ist das?"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    aria-label="Antwort"
                    aria-autocomplete="list"
                    aria-controls="answer-suggestions"
                    aria-expanded={suggestions.length > 0}
                    aria-activedescendant={hl >= 0 ? `answer-suggestion-${hl}` : undefined}
                    onChange={(e) => {
                      setInput(e.target.value);
                      setHl(-1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        onEnter();
                      } else if (e.key === 'ArrowDown' && suggestions.length) {
                        e.preventDefault();
                        setHl((h) => (h + 1) % suggestions.length);
                      } else if (e.key === 'ArrowUp' && suggestions.length) {
                        e.preventDefault();
                        setHl((h) => (h <= 0 ? suggestions.length - 1 : h - 1));
                      } else if (e.key === 'Escape') setHl(-1);
                    }}
                  />
                  {suggestions.length > 0 && (
                    <ul id="answer-suggestions" className="glass absolute z-10 mt-1 w-full overflow-hidden rounded-xl" role="listbox">
                      {suggestions.map((c, i) => (
                        <li id={`answer-suggestion-${i}`} key={c.iso} role="option" aria-selected={i === hl}>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => submit(null, c, 'text')}
                            className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-white hover:bg-white/10 ${i === hl ? 'bg-white/10' : ''}`}
                          >
                            {settings.lang === 'de' ? c.de : c.en}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <div className="mt-3 flex flex-wrap justify-between gap-2">
                <button
                  className="btn-ghost text-sm"
                  disabled={hintsLeft <= 0 || s.locked}
                  onClick={useHint}
                >
                  <Lightbulb size={16} /> Hinweis ({Math.max(0, hintsLeft)})
                </button>
                <div className="flex gap-2">
                  <button className="btn-ghost text-sm" onClick={() => submit(null)}>
                    <SkipForward size={16} /> Überspringen
                  </button>
                  {!options && (
                    <button className="btn-primary text-sm" onClick={onEnter} disabled={!input.trim() && hl < 0}>
                      Prüfen ↵
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {s.phase === 'done' && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/75 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-labelledby="round-result-title">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            className="card my-auto max-h-[min(90vh,52rem)] w-full max-w-xl overflow-y-auto border-white/10 bg-ink-900 p-5 text-center shadow-2xl shadow-black/50 sm:p-8"
          >
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-indigo-100/10 bg-indigo-100/[0.07] text-indigo-100">
              <Trophy size={28} />
            </div>
            <h2 id="round-result-title" className="mt-4 font-display text-2xl font-semibold text-white sm:text-3xl">Runde beendet</h2>
            <div className="mt-1 text-sm text-slate-400">{modeLabel(config)}</div>
            <div className="mt-6 rounded-2xl border border-white/[0.07] bg-ink-950/55 px-4 py-5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">Dein Ergebnis</div>
              <div className="mt-1 font-display text-5xl font-semibold tabular-nums tracking-tight text-white sm:text-6xl">{s.score.toLocaleString('de-DE')}</div>
              <div className="text-sm text-slate-400">Punkte</div>
            </div>
            {s.result?.newBest && (
              <div className="mt-3 rounded-xl border border-amber-200/15 bg-amber-200/[0.05] px-4 py-3 text-sm font-semibold text-amber-100" role="status">
                🏆 Neue persönliche Bestleistung
              </div>
            )}
            {s.cloudStatus === 'pending' && (
              <div role="status" className="mt-3 rounded-xl border border-sky-200/15 bg-sky-200/[0.05] px-4 py-3 text-sm text-sky-100">
                Ergebnis wird serverseitig geprüft und in die Cloud übertragen …
              </div>
            )}
            {s.cloudStatus === 'verified' && s.verifiedScore !== null && (
              <div role="status" className="mt-3 rounded-xl border border-emerald-200/15 bg-emerald-200/[0.05] px-4 py-3 text-sm text-emerald-100">
                Verifiziertes Cloud-Ergebnis: <strong>{s.verifiedScore.toLocaleString('de-DE')} Punkte</strong>
              </div>
            )}
            {s.cloudStatus === 'failed' && (
              <div role="alert" className="mt-3 rounded-xl border border-amber-200/15 bg-amber-200/[0.05] px-4 py-3 text-left text-sm text-amber-100">
                Nur lokal gespeichert. Das Cloud-Ergebnis wurde nicht übertragen{s.cloudError ? `: ${s.cloudError}` : '.'}
                {remoteTicket && s.cloudRetryable && (
                  <button type="button" onClick={retryCloudFinalization} className="ml-2 underline underline-offset-4 hover:text-white">Übertragung erneut versuchen</button>
                )}
              </div>
            )}
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                <div className="font-display text-xl font-semibold tabular-nums text-emerald-200">{correctCount}</div>
                <div className="text-xs text-slate-400">Richtig</div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                <div className="font-display text-xl font-semibold tabular-nums text-sky-100">{accuracy}%</div>
                <div className="text-xs text-slate-400">Genauigkeit</div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                <div className="font-display text-xl font-semibold tabular-nums text-rose-200">{s.answers.length - correctCount}</div>
                <div className="text-xs text-slate-400">Falsch / übersprungen</div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                <div className="font-display text-xl font-semibold tabular-nums text-orange-100">x{s.bestCombo}</div>
                <div className="text-xs text-slate-400">Beste Combo</div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                <div className="font-display text-xl font-semibold tabular-nums text-white">{durationLabel}</div>
                <div className="text-xs text-slate-400">Spieldauer</div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                <div className="font-display text-xl font-semibold tabular-nums text-white">{personalBest.toLocaleString('de-DE')}</div>
                <div className="text-xs text-slate-400">Persönliche Bestleistung</div>
              </div>
            </div>
            {s.result && (
              <div className="mt-4 rounded-xl border border-white/[0.06] bg-white/[0.025] px-4 py-3 text-sm text-slate-300">
                <div className="font-semibold text-indigo-100">+{s.result.xp} XP{s.result.leveledUp && ` · Level ${s.result.level} erreicht! 🎉`}</div>
                {s.result.newAchievements.map((a) => (
                  <div key={a.id} className="mt-1 text-amber-200">
                    🏅 {a.name}
                  </div>
                ))}
              </div>
            )}
            {s.answers.some((a) => !a.correct) && (
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {s.answers
                  .filter((a) => !a.correct)
                  .map((a, i) => (
                    <FlagThumb key={`${a.iso}-${i}`} iso={a.iso} className="h-6" />
                  ))}
              </div>
            )}
            <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
              <button className="btn-primary w-full sm:w-auto" onClick={onRestart}>
                <RotateCcw size={16} /> Nochmal
              </button>
              <button className="btn-ghost w-full sm:w-auto" onClick={() => navigate('/play')}>
                <Home size={16} /> Menü
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
