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
  rulesFor,
  scoreFor,
  shouldFinishRound,
} from '../lib/game';
import { isCorrect, suggest } from '../lib/match';
import { play } from '../lib/sound';
import { utcDayKey } from '../lib/storage';
import { AnswerLog, RunResult, useStore } from '../store/StoreContext';

type Phase = 'ask' | 'feedback' | 'done';

interface Feedback {
  correct: boolean;
  skipped: boolean;
  gained: number;
  country: Country;
  guess: string;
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
  const { settings, recordRun } = useStore();
  const rules = useMemo(() => rulesFor(config), [config]);
  const [, force] = useReducer((x: number) => x + 1, 0);

  const fixedRef = useRef<Question[] | null>(null);
  const streamRef = useRef<QuestionStream | null>(null);
  if (fixedRef.current === null && streamRef.current === null) {
    if (rules.maxQuestions !== null) fixedRef.current = buildFixedQuestions(config, rules);
    else streamRef.current = new QuestionStream(config, rules);
  }
  const total = fixedRef.current ? fixedRef.current.length : rules.maxQuestions;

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
    endAt: rules.timeLimit ? Date.now() + rules.timeLimit * 1000 : 0,
    answers: [] as AnswerLog[],
    locked: false,
    finished: false,
    feedback: null as Feedback | null,
    result: null as RunResult | null,
  });
  if (g.current.question === null) {
    g.current.question = getQuestion(0, 1);
    g.current.qStart = Date.now();
  }

  const latest = useRef({ recordRun, sound: settings.sound });
  latest.current = { recordRun, sound: settings.sound };
  const timeoutRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [input, setInput] = useState('');
  const [hl, setHl] = useState(-1);

  const clearTimer = () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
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
      play(s.result.leveledUp ? 'levelup' : 'gameover', latest.current.sound);
    } else {
      play('gameover', latest.current.sound);
    }
    force();
  };

  const nextQuestion = () => {
    const s = g.current;
    if (!canAdvanceQuestion(s)) return;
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

  const submit = (guess: string | null, picked?: Country) => {
    const s = g.current;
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
    };
    s.phase = 'feedback';
    clearTimer();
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
    if (hl >= 0 && suggestions[hl]) submit(null, suggestions[hl]);
    else submit(input);
  };

  const quit = () => {
    if (s.answers.length > 0) finish();
    else navigate('/play');
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-display text-lg font-bold text-white">{modeLabel(config)}</div>
          <div className="text-xs text-slate-400">
            {total ? `Frage ${Math.min(s.index + 1, total)} / ${total}` : `Frage ${s.index + 1}`}
            {rules.levels && ` · Level ${1 + Math.floor(s.answers.length / 4)}`}
          </div>
        </div>
        <button onClick={quit} className="btn-ghost text-sm" aria-label="Spiel beenden">
          <LogOut size={16} /> Beenden
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="chip" title="Punkte">
          <Trophy size={14} className="text-neon-cyan" /> {s.score}
        </span>
        <span className={`chip ${s.combo >= 3 ? 'text-orange-300' : ''}`} title="Combo">
          <Flame size={14} /> x{s.combo}
        </span>
        {Number.isFinite(s.lives) && (
          <span className="chip text-rose-300" title="Leben">
            {Array.from({ length: Math.max(0, s.lives) }, (_, i) => (
              <Heart key={i} size={14} fill="currentColor" />
            ))}
            {s.lives <= 0 && <Heart size={14} />}
          </span>
        )}
        {remaining !== null && (
          <span className={`chip ${remaining <= 10 ? 'text-rose-300' : ''}`} title="Restzeit">
            <Timer size={14} /> {remaining}s
          </span>
        )}
        {perQ !== null && (
          <span className="chip" title="Fragenzeit">
            <Zap size={14} /> {perQ}s
          </span>
        )}
      </div>
      <Progress value={progress} />

      <div className="card flex flex-col items-center gap-4">
        <FlagImage country={country} hidden className="h-48 w-full sm:h-72" />

        {hintLines.length > 0 && (
          <div className="flex flex-col items-center gap-1 text-sm text-amber-300">
            {hintLines.map((h) => (
              <span key={h}>💡 {h}</span>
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
                <button onClick={nextQuestion} className="btn-primary mt-3">
                  Weiter ↵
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
                  disabled={hintsLeft <= 0}
                  onClick={() => {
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
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="card max-h-[90vh] w-full max-w-md overflow-y-auto text-center">
            <Trophy className="mx-auto text-neon-cyan" size={36} />
            <h2 className="mt-2 font-display text-2xl font-bold text-white">Runde beendet</h2>
            <div className="text-sm text-slate-400">{modeLabel(config)}</div>
            <div className="my-4 font-display text-5xl font-bold text-white">{s.score}</div>
            {s.result?.newBest && <div className="mb-2 text-amber-300">🏆 Neuer Highscore!</div>}
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div className="rounded-xl bg-white/5 p-2">
                <div className="text-emerald-300">{s.answers.filter((a) => a.correct).length}</div>
                <div className="text-xs text-slate-400">Richtig</div>
              </div>
              <div className="rounded-xl bg-white/5 p-2">
                <div className="text-rose-300">{s.answers.filter((a) => !a.correct).length}</div>
                <div className="text-xs text-slate-400">Falsch</div>
              </div>
              <div className="rounded-xl bg-white/5 p-2">
                <div className="text-orange-300">x{s.bestCombo}</div>
                <div className="text-xs text-slate-400">Beste Combo</div>
              </div>
            </div>
            {s.result && (
              <div className="mt-3 text-sm text-slate-300">
                +{s.result.xp} XP{s.result.leveledUp && ` · Level ${s.result.level} erreicht! 🎉`}
                {s.result.newAchievements.map((a) => (
                  <div key={a.id} className="text-amber-300">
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
            <div className="mt-5 flex justify-center gap-2">
              <button className="btn-primary" onClick={onRestart}>
                <RotateCcw size={16} /> Nochmal
              </button>
              <button className="btn-ghost" onClick={() => navigate('/play')}>
                <Home size={16} /> Menü
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
