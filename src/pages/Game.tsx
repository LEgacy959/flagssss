import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Flame, Heart, Home, Lightbulb, LogOut, RotateCcw, SkipForward, Timer, Trophy, X, Zap } from 'lucide-react';
import { CONTINENTS, COUNTRIES, COUNTRY_BY_ISO, Country } from '../data/countries';
import { FlagImage, FlagThumb } from '../components/FlagImage';
import { Progress } from '../components/ui';
import { isAccountXpConfig } from '../lib/accountXp';
import type { AccountProgress } from '../lib/accountProgress';
import { ACHIEVEMENTS, rankFor } from '../lib/progress';
import { features } from '../lib/features';
import { predictOnlineAnswer } from '../lib/onlineAnswerPrediction';
import { expectedOnlineMs } from '../lib/onlineTiming';
import { supabaseConfigured } from '../lib/supabase';
import { markOnlineQuestionReady, OnlineRunOverError, startOnlineRun, submitOnlineAnswer, submitOnlineRun, useOnlineHint as requestOnlineHint } from '../services/onlineRunService';
import { useAccountXp } from '../context/AccountXpContext';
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
import { AnswerLog, useStore } from '../store/StoreContext';
import { useAuth } from '../context/AuthContext';

type Phase = 'ask' | 'feedback' | 'done';

interface Feedback {
  correct: boolean;
  skipped: boolean;
  gained: number;
  /** Answer country; null while an online answer is shown before the server confirmed it. */
  country: Country | null;
  guess: string;
  /** false: immediate online feedback (skipped or certainly wrong) still waiting for run-answer. */
  confirmed: boolean;
}

/** An online answer as sent to run-answer. Retries resend exactly this input for the same index. */
interface PendingAnswer {
  index: number;
  guessType: 'text' | 'skip';
  guess: string | null;
  skipped: boolean;
  /** The answer as shown to the player. */
  display: string;
  question: Question;
}

/** run-next request for the question after the current one, started while the feedback is shown. */
interface QuestionPrefetch {
  index: number;
  promise: Promise<Question>;
  question: Question | null;
  error: unknown;
}

/** Account XP of a round. Only server-verified rounds of regular accounts can reach "awarded". */
type XpStatus =
  | { kind: 'none' }
  | { kind: 'pending' }
  | { kind: 'awarded'; gained: number; progress: AccountProgress | null; levelBefore: number | null; achievements: string[] }
  | { kind: 'not-eligible' }
  | { kind: 'incomplete' }
  | { kind: 'failed'; message: string; retry: boolean };

/** Server-side run of a regular account (every mode except training). Frozen at the start of the round. */
interface OnlineRun {
  userId: string;
  status: 'starting' | 'ready' | 'failed';
  sessionId: string | null;
  total: number | null;
  /** An answer or hint request is in flight. */
  pending: boolean;
  error: string | null;
  /** Settles when the answer in flight is resolved; the run is submitted only afterwards. */
  inFlight: Promise<void> | null;
  /** Answer whose request failed; it can only be sent again unchanged. */
  failedAnswer: PendingAnswer | null;
  prefetch: QuestionPrefetch | null;
  /** The player wants to advance and the next question is still loading. */
  loadingNext: boolean;
}

/** Feedback durations, as in the local game. */
const FEEDBACK_CORRECT_MS = 900;
const FEEDBACK_WRONG_MS = 2000;

/** The server reveals the answer country only by name; map it back for local statistics. */
function countryFromAnswer(answer: { de: string; en: string }, fallback: Country): Country {
  return COUNTRIES.find((country) => country.de === answer.de && country.en === answer.en) ?? { ...fallback, de: answer.de, en: answer.en };
}

/** Decodes a prefetched flag in advance, so it appears without delay. */
function preloadFlag(question: Question): void {
  if (typeof Image === 'undefined') return;
  const image = new Image();
  image.src = question.country.flag;
  void image.decode?.().catch(() => undefined);
}

export default function Game() {
  const location = useLocation();
  const { settings } = useStore();
  const [runId, setRunId] = useState(0);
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
  return <Run key={runId} config={config} onRestart={() => setRunId((n) => n + 1)} />;
}

function Run({ config, onRestart }: { config: GameConfig; onRestart: () => void }) {
  const navigate = useNavigate();
  const { settings } = useStore();
  const { user, loading: authLoading } = useAuth();
  const accountXp = useAccountXp();
  // Account progress before the round: personal best and level-up are compared against it.
  const progressBefore = useRef(accountXp.progress);
  const startingAccount = useRef(!authLoading && user && !user.is_anonymous ? user.id : undefined);
  const rules = useMemo(() => rulesFor(config), [config]);
  const [, force] = useReducer((x: number) => x + 1, 0);

  // Guests, anonymous accounts and training rounds play locally and never earn XP or progress.
  const onlineRef = useRef<OnlineRun | null | undefined>(undefined);
  if (onlineRef.current === undefined) {
    onlineRef.current = features.accountXp && supabaseConfigured && isAccountXpConfig(config) && !authLoading && user && !user.is_anonymous
      ? {
          userId: user.id, status: 'starting', sessionId: null, total: null, pending: false, error: null,
          inFlight: null, failedAnswer: null, prefetch: null, loadingNext: false,
        }
      : null;
  }
  const online = onlineRef.current;

  const fixedRef = useRef<Question[] | null>(null);
  const streamRef = useRef<QuestionStream | null>(null);
  if (!online && fixedRef.current === null && streamRef.current === null) {
    if (rules.maxQuestions !== null) fixedRef.current = buildFixedQuestions(config, rules);
    else streamRef.current = new QuestionStream(config, rules);
  }
  const total = online ? online.total : fixedRef.current ? fixedRef.current.length : rules.maxQuestions;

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
    onlineHints: [] as string[],
    qStart: Date.now(),
    startedAt: Date.now(),
    endAt: rules.timeLimit ? Date.now() + rules.timeLimit * 1000 : 0,
    answers: [] as AnswerLog[],
    locked: false,
    finished: false,
    feedback: null as Feedback | null,
    /** Online: when the feedback of the current answer ends and the round moves on. */
    feedbackUntil: 0,
    newBest: false,
    /** Why the server ended the round early (no lives left, time is up); shown on the result screen. */
    runOver: null as string | null,
    xp: { kind: 'none' } as XpStatus,
  });
  if (authLoading || user?.is_anonymous || startingAccount.current !== user?.id) startingAccount.current = undefined;
  // Progress may still be loading when the round starts: take it over as soon as it arrives.
  if (!progressBefore.current && accountXp.progress && online && online.userId === user?.id && !g.current.finished) {
    progressBefore.current = accountXp.progress;
  }
  if (!online && g.current.question === null) {
    g.current.question = getQuestion(0, 1);
    g.current.qStart = Date.now();
  }

  const latest = useRef({ sound: settings.sound, userId: user?.id, refreshAccountXp: accountXp.refresh });
  latest.current = { sound: settings.sound, userId: user?.id, refreshAccountXp: accountXp.refresh };
  const accountChanged = () => !!online && latest.current.userId !== online.userId;

  // Start the server-side run once; the server chooses and stores all questions.
  const startRequested = useRef(false);
  useEffect(() => {
    const run = onlineRef.current;
    if (!run || startRequested.current) return;
    startRequested.current = true;
    startOnlineRun(config, crypto.randomUUID())
      .then((ticket) => {
        if (g.current.finished) return;
        run.sessionId = ticket.sessionId;
        run.total = ticket.questionCount;
        run.status = 'ready';
        g.current.question = ticket.question;
        g.current.startedAt = Date.now();
        g.current.qStart = Date.now();
        // Time Attack runs on the server clock: the window started with the server-side session.
        if (rules.timeLimit) g.current.endAt = Date.now() + (ticket.endsInMs ?? rules.timeLimit * 1000);
        force();
      })
      .catch(() => {
        run.status = 'failed';
        force();
      });
  }, [config]);

  /** Submits a server-side run; XP, level and achievements come only from the server. */
  const submitRunXp = () => {
    const s = g.current;
    const run = onlineRef.current;
    if (!run?.sessionId) return;
    s.xp = { kind: 'pending' };
    submitOnlineRun(run.sessionId)
      .then(async ({ xp }) => {
        if (xp === null) {
          s.xp = { kind: 'not-eligible' };
        } else {
          const progress = run.userId === latest.current.userId ? await latest.current.refreshAccountXp() : null;
          const before = progressBefore.current;
          const achievements = progress
            ? progress.achievements.filter((a) => a.runId === run.sessionId).map((a) => a.id)
            : [];
          if (progress && before) s.newBest = (progress.modes.find((m) => m.key === modeKey(config))?.bestScore ?? 0) > (before.modes.find((m) => m.key === modeKey(config))?.bestScore ?? 0);
          s.xp = { kind: 'awarded', gained: xp, progress, levelBefore: before?.level ?? null, achievements };
          if (progress && before && progress.level > before.level) play('levelup', latest.current.sound);
        }
        force();
      })
      .catch(() => {
        s.xp = { kind: 'failed', message: 'Die Runde konnte nicht vom Server bestätigt werden. Es wurden keine XP gutgeschrieben.', retry: true };
        force();
      });
  };
  const timeoutRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [input, setInput] = useState('');
  const [hl, setHl] = useState(-1);

  const prefetchTimerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };

  const clearPrefetchTimer = () => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

  const finish = () => {
    const s = g.current;
    if (s.finished) return;
    s.finished = true;
    s.locked = true;
    clearTimer();
    clearPrefetchTimer();
    s.phase = 'done';
    // Nothing is stored locally: progress exists only for accounts, on the server.
    play('gameover', latest.current.sound);
    if (online?.sessionId) {
      const decideXp = () => {
        if (accountChanged()) {
          s.xp = { kind: 'failed', message: 'Das Konto hat sich während der Runde geändert. Es wurden keine XP gutgeschrieben.', retry: false };
        } else if (online.total !== null ? s.answers.length === online.total : s.answers.length > 0) {
          submitRunXp();
        } else {
          s.xp = { kind: 'incomplete' };
        }
        force();
      };
      // An answer still in flight is resolved first: the run is submitted only after the server has it.
      if (online.inFlight) {
        s.xp = { kind: 'pending' };
        void online.inFlight.then(decideXp);
      } else {
        decideXp();
      }
    }
    force();
  };

  /** Shows question `index` that the server has issued. */
  const showOnlineQuestion = (index: number, question: Question) => {
    const s = g.current;
    s.index = index;
    s.question = question;
    s.hintsUsed = 0;
    s.onlineHints = [];
    s.feedback = null;
    s.phase = 'ask';
    s.locked = false;
    s.qStart = Date.now();
    setInput('');
    setHl(-1);
    force();
  };

  /** Starts run-next for `index` once; later calls reuse the request unless it failed for a retryable reason. */
  const startPrefetch = (run: OnlineRun, index: number): QuestionPrefetch | null => {
    if (!run.sessionId || g.current.finished) return null;
    const current = run.prefetch;
    if (current && current.index === index && (current.error === null || current.error instanceof OnlineRunOverError)) return current;
    // Assigned below, before either callback can run.
    let entry: QuestionPrefetch;
    const promise = markOnlineQuestionReady(run.sessionId, index).then(
      (question) => {
        entry.question = question;
        preloadFlag(question);
        return question;
      },
      (error: unknown) => {
        entry.error = error;
        throw error;
      },
    );
    // Errors are handled when the player advances.
    promise.catch(() => undefined);
    entry = { index, promise, question: null, error: null };
    run.prefetch = entry;
    return entry;
  };

  /**
   * Requests the next question so that it arrives about when the feedback ends. The server starts the
   * answer clock when it issues a question, so it is not requested earlier than needed.
   */
  const schedulePrefetch = (run: OnlineRun) => {
    const s = g.current;
    const nextIndex = s.index + 1;
    clearPrefetchTimer();
    if (shouldFinishRound({ nextIndex, total: run.total, lives: s.lives, timeLimit: rules.timeLimit, endAt: s.endAt, now: Date.now() })) return;
    const delay = Math.max(0, s.feedbackUntil - Date.now() - expectedOnlineMs('run-next', 500));
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null;
      const st = g.current;
      if (!st.finished && st.index === nextIndex - 1 && st.phase === 'feedback') startPrefetch(run, nextIndex);
    }, delay);
  };

  /** Moves on automatically when the feedback time is over. */
  const scheduleAdvance = () => {
    clearTimer();
    timeoutRef.current = window.setTimeout(() => nextRef.current(), Math.max(0, g.current.feedbackUntil - Date.now()));
  };

  const nextQuestion = () => {
    const s = g.current;
    if (!canAdvanceQuestion(s)) return;
    if (online) {
      // Immediate feedback not yet confirmed by the server: move on as soon as the server answers.
      if (!s.feedback?.confirmed) {
        s.feedbackUntil = Date.now();
        return;
      }
      if (online.loadingNext || !online.sessionId) return;
      clearTimer();
      clearPrefetchTimer();
      const currentIndex = s.index;
      const nextIndex = currentIndex + 1;
      if (shouldFinishRound({ nextIndex, total: online.total, lives: s.lives, timeLimit: rules.timeLimit, endAt: s.endAt, now: Date.now() })) {
        finish();
        return;
      }
      if (accountChanged()) {
        finish();
        return;
      }
      const entry = startPrefetch(online, nextIndex);
      if (!entry) return;
      if (entry.question) {
        showOnlineQuestion(nextIndex, entry.question);
        return;
      }
      online.loadingNext = true;
      online.error = null;
      force();
      entry.promise
        .then((question) => {
          online.loadingNext = false;
          if (s.finished || s.index !== currentIndex) return;
          if (accountChanged()) {
            finish();
            return;
          }
          showOnlineQuestion(nextIndex, question);
        })
        .catch((error: unknown) => {
          online.loadingNext = false;
          if (s.finished || s.index !== currentIndex) return;
          if (error instanceof OnlineRunOverError) {
            s.runOver = error.message;
            finish();
            return;
          }
          online.error = 'Die nächste Frage konnte nicht geladen werden. Bitte versuche es erneut.';
          force();
        });
      return;
    }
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
    const q = getQuestion(nextIndex, level);
    if (!q) {
      finish();
      return;
    }
    s.index = nextIndex;
    s.question = q;
    s.hintsUsed = 0;
    s.feedback = null;
    s.phase = 'ask';
    s.locked = false;
    s.qStart = Date.now();
    setInput('');
    setHl(-1);
    force();
  };

  /**
   * Sends an answer to run-answer. Score, combo, lives and correctness come only from the server;
   * the immediate feedback is replaced by the server's result.
   */
  const sendOnlineAnswer = (run: OnlineRun, answer: PendingAnswer) => {
    const s = g.current;
    if (!run.sessionId) return;
    run.pending = true;
    run.error = null;
    run.failedAnswer = null;
    const settled = submitOnlineAnswer(run.sessionId, answer.index, answer.guessType, answer.guess)
      .then((result) => {
        run.pending = false;
        if (s.index !== answer.index || accountChanged()) return;
        const country = countryFromAnswer(result.answerCountry, answer.question.country);
        s.score = result.score;
        s.combo = result.combo;
        s.bestCombo = result.bestCombo;
        // Same lives as on the server: no answer may follow the last lost life.
        if (!result.correct && Number.isFinite(s.lives)) s.lives -= 1;
        s.answers.push({ iso: country.iso, correct: result.correct, time: result.answerMs / 1000 });
        // The round ended while the answer was in flight (time is up, player quit): keep the server's totals.
        if (s.finished) {
          force();
          return;
        }
        const shown = s.phase === 'feedback' ? s.feedback : null;
        if (result.correct) play(s.combo > 0 && s.combo % 5 === 0 ? 'combo' : 'correct', latest.current.sound, s.combo);
        else if (!shown) play('wrong', latest.current.sound);
        // Without immediate feedback, or when the server contradicts it, the feedback time starts now.
        if (!shown || shown.correct !== result.correct) {
          s.feedbackUntil = Date.now() + (result.correct ? FEEDBACK_CORRECT_MS : FEEDBACK_WRONG_MS);
        }
        s.feedback = { correct: result.correct, skipped: answer.skipped, gained: result.gained, country, guess: answer.display, confirmed: true };
        s.phase = 'feedback';
        scheduleAdvance();
        schedulePrefetch(run);
        force();
      })
      .catch((error: unknown) => {
        run.pending = false;
        if (s.finished || s.index !== answer.index) return;
        if (error instanceof OnlineRunOverError) {
          s.runOver = error.message;
          finish();
          return;
        }
        // The server may already have recorded the answer: only the same answer may be sent again.
        clearTimer();
        s.feedback = null;
        s.phase = 'ask';
        s.locked = true;
        run.failedAnswer = answer;
        run.error = 'Die Antwort konnte nicht übermittelt werden.';
        force();
      });
    run.inFlight = settled;
    void settled.then(() => {
      if (run.inFlight === settled) run.inFlight = null;
    });
    force();
  };

  /** Online answer: immediate feedback when the outcome is certain, the server decides in any case. */
  const submitOnline = (run: OnlineRun, guess: string | null, picked?: Country) => {
    const s = g.current;
    if (!canSubmitAnswer(s) || !s.question || !run.sessionId || run.pending || run.failedAnswer) return;
    const skipped = guess === null && !picked;
    const text = (picked ? picked.de : guess ?? '').trim().slice(0, 128);
    if (!skipped && !text) return;
    if (accountChanged()) {
      finish();
      return;
    }
    s.locked = true;
    const answer: PendingAnswer = {
      index: s.index,
      guessType: skipped ? 'skip' : 'text',
      guess: skipped ? null : text,
      skipped,
      display: picked ? (settings.lang === 'de' ? picked.de : picked.en) : guess ?? '',
      question: s.question,
    };
    // Skipped or matching no country of the flag's continent: wrong for certain, shown at once.
    if (predictOnlineAnswer(answer.guess, s.question.country.continent, rules.exact) !== 'unknown') {
      s.feedback = { correct: false, skipped, gained: 0, country: null, guess: answer.display, confirmed: false };
      s.phase = 'feedback';
      s.feedbackUntil = Date.now() + FEEDBACK_WRONG_MS;
      play('wrong', latest.current.sound);
    }
    sendOnlineAnswer(run, answer);
  };

  const retryOnlineAnswer = () => {
    const run = onlineRef.current;
    const s = g.current;
    if (!run?.failedAnswer || run.pending || s.finished || run.failedAnswer.index !== s.index) return;
    if (accountChanged()) {
      finish();
      return;
    }
    sendOnlineAnswer(run, run.failedAnswer);
  };

  /** Server-side hint: the server counts used hints and returns the hint text. */
  const requestHint = (run: OnlineRun) => {
    const s = g.current;
    if (!run.sessionId || run.pending || s.phase !== 'ask' || s.finished || s.hintsUsed >= rules.hints) return;
    run.pending = true;
    run.error = null;
    force();
    const index = s.index;
    requestOnlineHint(run.sessionId, index, rules.hints)
      .then((result) => {
        run.pending = false;
        if (s.finished || s.index !== index) return;
        s.hintsUsed = Math.min(rules.hints, result.hintCount);
        s.onlineHints = [...s.onlineHints, settings.lang === 'de' ? result.hint.de : result.hint.en];
        play('click', latest.current.sound);
        force();
      })
      .catch(() => {
        run.pending = false;
        run.error = 'Der Hinweis konnte nicht geladen werden. Bitte versuche es erneut.';
        force();
      });
  };

  const submit = (guess: string | null, picked?: Country) => {
    const s = g.current;
    if (online) {
      submitOnline(online, guess, picked);
      return;
    }
    if (!canSubmitAnswer(s) || !s.question) return;
    if (isTimeExpired(rules.timeLimit, s.endAt, Date.now())) {
      finish();
      return;
    }
    const country = s.question.country;
    const skipped = guess === null && !picked;
    if (!skipped && !picked && !guess!.trim()) return;
    s.locked = true;

    const seconds = Math.max(0, (Date.now() - s.qStart) / 1000);
    const ok = picked ? picked.iso === country.iso : !skipped && isCorrect(guess!, country, rules.exact);
    let gained = 0;
    if (ok) {
      gained = scoreFor({
        difficulty: config.difficulty,
        combo: s.combo,
        seconds,
        hintsUsed: s.hintsUsed,
        choices: !!s.question.options,
      });
      s.score += gained;
      s.combo += 1;
      s.bestCombo = Math.max(s.bestCombo, s.combo);
      play(s.combo > 0 && s.combo % 5 === 0 ? 'combo' : 'correct', latest.current.sound, s.combo);
    } else {
      s.combo = 0;
      if (Number.isFinite(s.lives)) s.lives -= 1;
      play('wrong', latest.current.sound);
    }
    s.answers.push({ iso: country.iso, correct: ok, time: seconds });
    s.feedback = {
      correct: ok,
      skipped,
      gained,
      country,
      guess: picked ? (settings.lang === 'de' ? picked.de : picked.en) : guess ?? '',
      confirmed: true,
    };
    s.phase = 'feedback';
    clearTimer();
    timeoutRef.current = window.setTimeout(nextQuestion, ok ? FEEDBACK_CORRECT_MS : FEEDBACK_WRONG_MS);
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

  useEffect(() => () => {
    clearTimer();
    clearPrefetchTimer();
  }, []);

  const s = g.current;
  const q = s.question;
  const options = q?.options;
  const showSuggestions = !options && s.phase === 'ask' && !s.locked;
  // Timer ticks re-render the round several times a second; the suggestions depend only on the input.
  const suggestions = useMemo(() => (showSuggestions ? suggest(input, settings.lang) : []), [showSuggestions, input, settings.lang]);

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

  if (online && online.status !== 'ready') {
    const failed = online.status === 'failed';
    return (
      <div className="card mx-auto flex max-w-xl flex-col items-center gap-3 py-10 text-center" role={failed ? 'alert' : 'status'}>
        {failed ? (
          <>
            <h1 className="font-display text-xl font-bold text-white">Gewertete Runde nicht verfügbar</h1>
            <p className="text-sm text-slate-400">Die Runde konnte nicht auf dem Server gestartet werden. Ohne Serverprüfung werden keine Konto-XP vergeben.</p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <button className="btn-primary" onClick={onRestart}>
                <RotateCcw size={16} /> Erneut versuchen
              </button>
              <button className="btn-ghost" onClick={() => navigate('/play')}>
                <Home size={16} /> Zur Modusauswahl
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/10 border-t-neon-violet" aria-hidden="true" />
            <p className="text-sm text-slate-400">Gewertete Runde wird vorbereitet …</p>
          </>
        )}
      </div>
    );
  }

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

  const hintsLeft = rules.hints - s.hintsUsed;
  const country = q.country;
  const name = settings.lang === 'de' ? country.de : country.en;
  // Online questions do not reveal the country; the feedback carries the answer from the server.
  const feedbackCountry = s.feedback?.country;
  const feedbackName = s.feedback
    ? feedbackCountry ? (settings.lang === 'de' ? feedbackCountry.de : feedbackCountry.en) : '…'
    : name;
  /** Online: no further answer while one is being checked or has to be sent again. */
  const answerBlocked = !!online && (online.pending || !!online.failedAnswer);
  const correctCount = s.answers.filter((answer) => answer.correct).length;
  const accuracy = s.answers.length ? Math.round((correctCount / s.answers.length) * 100) : 0;
  const elapsed = Math.max(0, Math.round((Date.now() - g.current.startedAt) / 1000));
  const durationLabel = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
  const bestBefore = progressBefore.current?.modes.find((m) => m.key === modeKey(config))?.bestScore;
  const personalBest = online && bestBefore !== undefined ? Math.max(bestBefore, s.score) : online && progressBefore.current ? s.score : null;
  const hintLines: string[] = online ? s.onlineHints : [];
  if (!online && s.hintsUsed >= 1) {
    const c = CONTINENTS.find((x) => x.id === country.continent);
    hintLines.push(`Kontinent: ${settings.lang === 'de' ? c?.de : c?.en}`);
  }
  if (!online && s.hintsUsed >= 2) hintLines.push(`Anfangsbuchstabe: ${name[0]} · ${name.length} Zeichen`);
  if (!online && s.hintsUsed >= 3) hintLines.push(`Name: ${name.slice(0, Math.ceil(name.length / 2))}…`);

  const remaining = rules.timeLimit !== null ? Math.max(0, Math.ceil((s.endAt - Date.now()) / 1000)) : null;
  const perQ =
    rules.perQuestionTime !== null && s.phase === 'ask'
      ? Math.max(0, Math.ceil(rules.perQuestionTime - (Date.now() - s.qStart) / 1000))
      : null;
  const progress =
    remaining !== null && rules.timeLimit ? remaining / rules.timeLimit : total ? (s.index + (s.phase === 'feedback' ? 1 : 0)) / total : 0;

  const onEnter = () => {
    if (hl >= 0 && suggestions[hl]) submit(null, suggestions[hl]);
    else submit(input);
  };

  const quit = () => {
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
            {rules.levels && ` · Spielstufe ${1 + Math.floor(s.answers.length / 4)}`}
            {online && ' · Gewertet für dein Konto'}
          </div>
        </div>
        <button onClick={quit} className="btn-ghost shrink-0 text-sm" aria-label="Spiel beenden">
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
                {s.feedback.correct ? feedbackName : `Richtig wäre: ${feedbackName}`}
                {!s.feedback.correct && !s.feedback.skipped && s.feedback.guess && (
                  <span className="text-slate-400"> (deine Antwort: {s.feedback.guess})</span>
                )}
              </div>
              {!s.finished && (
                <button onClick={nextQuestion} className="btn-primary mt-3" disabled={!!online?.loadingNext}>
                  {online?.loadingNext ? 'Nächste Flagge lädt …' : 'Weiter ↵'}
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
                            onClick={() => submit(null, c)}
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
                  disabled={hintsLeft <= 0 || answerBlocked}
                  onClick={() => {
                    if (online) {
                      requestHint(online);
                      return;
                    }
                    if (g.current.hintsUsed < rules.hints) {
                      g.current.hintsUsed += 1;
                      play('click', settings.sound);
                      force();
                    }
                  }}
                >
                  <Lightbulb size={16} /> Hinweis ({Math.max(0, hintsLeft)})
                </button>
                <div className="flex gap-2">
                  <button className="btn-ghost text-sm" onClick={() => submit(null)} disabled={answerBlocked}>
                    <SkipForward size={16} /> Überspringen
                  </button>
                  {!options && (
                    <button className="btn-primary text-sm" onClick={onEnter} disabled={(!input.trim() && hl < 0) || answerBlocked}>
                      Prüfen ↵
                    </button>
                  )}
                </div>
              </div>
              {online?.pending && s.locked && (
                <p className="mt-3 text-center text-sm text-slate-400" role="status">Antwort wird geprüft …</p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        {online?.error && !s.finished && (
          <div className="w-full rounded-xl border border-rose-300/20 bg-rose-500/10 px-4 py-3 text-center text-sm text-rose-100" role="alert">
            <p>{online.error}</p>
            {online.failedAnswer && (
              <button className="btn-ghost mt-2 text-sm" onClick={retryOnlineAnswer} disabled={online.pending}>
                <RotateCcw size={14} /> Antwort erneut senden
              </button>
            )}
          </div>
        )}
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
            {s.runOver && (
              <div className="mt-3 rounded-xl border border-rose-300/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-100" role="status">
                {s.runOver} Gewertet werden die Antworten bis dahin.
              </div>
            )}
            {s.newBest && (
              <div className="mt-3 rounded-xl border border-amber-200/15 bg-amber-200/[0.05] px-4 py-3 text-sm font-semibold text-amber-100" role="status">
                🏆 Neue persönliche Bestleistung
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
                <div className="font-display text-xl font-semibold tabular-nums text-white">{personalBest === null ? '–' : personalBest.toLocaleString('de-DE')}</div>
                <div className="text-xs text-slate-400">Persönliche Bestleistung</div>
              </div>
            </div>
            {(s.answers.length > 0 || s.xp.kind === 'pending') && (
              <div className="mt-4 rounded-xl border border-white/[0.06] bg-white/[0.025] px-4 py-3 text-sm text-slate-300">
                <RoundXp
                  xp={s.xp}
                  online={!!online}
                  hint={user && !user.is_anonymous
                    ? 'Trainingsrunden werden nicht gewertet.'
                    : 'XP, Level, Erfolge und Statistiken gibt es nur mit einem angemeldeten Konto.'}
                  onRetry={submitRunXp}
                />
              </div>
            )}
            {s.answers.some((a) => !a.correct) && (
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {s.answers
                  .filter((a) => !a.correct && COUNTRY_BY_ISO[a.iso])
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

function RoundXp({ xp, online, hint, onRetry }: { xp: XpStatus; online: boolean; hint: string | null; onRetry: () => void }) {
  if (!online || xp.kind === 'none') {
    return (
      <>
        <div className="font-semibold text-indigo-100">XP sind für diese Runde nicht verfügbar.</div>
        {hint && <div className="mt-1 text-xs text-slate-400">{hint}</div>}
      </>
    );
  }
  if (xp.kind === 'pending') {
    return <div className="font-semibold text-indigo-100" role="status">Konto-XP werden vom Server bestätigt …</div>;
  }
  if (xp.kind === 'incomplete') {
    return <div className="font-semibold text-indigo-100">Nur vollständig gespielte Runden werden gewertet. Es wurden keine Konto-XP vergeben.</div>;
  }
  if (xp.kind === 'not-eligible') {
    return <div className="font-semibold text-indigo-100">Für diese Runde wurden keine Konto-XP vergeben.</div>;
  }
  if (xp.kind === 'failed') {
    return (
      <div role="alert">
        <div className="font-semibold text-rose-200">{xp.message}</div>
        {xp.retry && (
          <button className="btn-ghost mt-2 text-sm" onClick={onRetry}>
            <RotateCcw size={14} /> Erneut bestätigen
          </button>
        )}
      </div>
    );
  }
  const progress = xp.progress;
  const rank = progress ? rankFor(progress.level) : null;
  return (
    <div role="status">
      <div className="font-display text-lg font-semibold text-indigo-100">+{xp.gained.toLocaleString('de-DE')} Konto-XP</div>
      {progress && xp.levelBefore !== null && progress.level > xp.levelBefore && (
        <div className="mt-1 font-semibold text-amber-100">Level {progress.level} erreicht! 🎉</div>
      )}
      {progress && progress.xpToday >= progress.xpDayLimit ? (
        <div className="mt-1 text-xs text-slate-400">
          Tageslimit von {progress.xpDayLimit.toLocaleString('de-DE')} XP erreicht. Ab 00:00 Uhr UTC gibt es wieder XP.
        </div>
      ) : progress && xp.gained >= progress.xpRunLimit ? (
        <div className="mt-1 text-xs text-slate-400">Höchstwert von {progress.xpRunLimit.toLocaleString('de-DE')} XP pro Runde erreicht.</div>
      ) : null}
      {xp.achievements.map((id) => (
        <div key={id} className="mt-1 text-amber-200">🏅 {ACHIEVEMENTS.find((a) => a.id === id)?.name ?? id}</div>
      ))}
      {progress && rank ? (
        <div className="mt-2 space-y-1.5 text-left">
          <div className="text-xs text-slate-400">
            Level {progress.level} · <span style={{ color: rank.color }}>{rank.name}</span>
          </div>
          <Progress value={progress.levelXp / progress.levelNeed} />
          <div className="text-xs text-slate-500">
            Noch {(progress.levelNeed - progress.levelXp).toLocaleString('de-DE')} XP bis Level {progress.level + 1}
          </div>
        </div>
      ) : (
        <div className="mt-1 text-xs text-slate-400">Der Kontostand konnte gerade nicht geladen werden.</div>
      )}
    </div>
  );
}
