import { COUNTRY_BY_ISO } from '../data/countries.ts';
import { GameConfig, rulesFor, scoreFor } from './game.ts';
import { isCorrect } from './match.ts';

export interface ServerQuestion {
  iso: string;
  options?: string[];
}

export interface OnlineAnswer {
  guessType: 'text' | 'choice' | 'skip';
  guess: string | null;
  hintsUsed: number;
  seconds: number;
}

export interface VerifiedRun {
  score: number;
  correct: number;
  totalQuestions: number;
  bestCombo: number;
  durationMs: number;
  averageAnswerMs: number;
  countriesPlayed: string[];
}

export interface OnlineGuess {
  guessType: OnlineAnswer['guessType'];
  guess: string | null;
}

export interface VerifiedAnswer {
  correct: boolean;
  gained: number;
  score: number;
  combo: number;
  bestCombo: number;
  answerMs: number;
}

export function verifyOnlineAnswer(
  config: GameConfig,
  question: ServerQuestion,
  answer: OnlineGuess,
  hintsUsed: number,
  currentCombo: number,
  currentScore: number,
  bestCombo: number,
  serverElapsedMs: number,
): VerifiedAnswer {
  const country = COUNTRY_BY_ISO[question.iso];
  if (!country) throw new Error('Die Frage enthält ein ungültiges Land.');
  if (!Number.isFinite(serverElapsedMs) || serverElapsedMs < 0 || serverElapsedMs > 7_200_000) {
    throw new Error('Ungültige Antwortzeit.');
  }
  const rules = rulesFor(config);
  if (!Number.isInteger(hintsUsed) || hintsUsed < 0 || hintsUsed > rules.hints) throw new Error('Ungültige Anzahl verwendeter Hinweise.');

  let correct = false;
  if (answer.guessType === 'skip') {
    if (answer.guess !== null) throw new Error('Ungültige übersprungene Antwort.');
  } else if (answer.guessType === 'choice') {
    if (!rules.choices || !question.options || !answer.guess || !question.options.includes(answer.guess)) {
      throw new Error('Ungültige Antwortauswahl.');
    }
    correct = answer.guess === country.iso;
  } else if (answer.guessType === 'text') {
    if (typeof answer.guess !== 'string' || answer.guess.length > 128) throw new Error('Ungültige Texteingabe.');
    correct = isCorrect(answer.guess, country, rules.exact);
  } else {
    throw new Error('Ungültiger Antworttyp.');
  }

  const answerMs = Math.max(0, Math.round(serverElapsedMs));
  const gained = correct
    ? scoreFor({
      difficulty: config.difficulty,
      combo: currentCombo,
      seconds: answerMs / 1000,
      hintsUsed,
      choices: !!question.options?.length,
    })
    : 0;
  const combo = correct ? currentCombo + 1 : 0;
  const nextBestCombo = Math.max(bestCombo, combo);
  const score = currentScore + gained;
  if (score > 1_000_000) throw new Error('Punktzahl überschreitet das zulässige Maximum.');

  return { correct, gained, score, combo, bestCombo: nextBestCombo, answerMs };
}

export function verifyOnlineRun(
  config: GameConfig,
  questions: readonly ServerQuestion[],
  answers: readonly OnlineAnswer[],
  serverDurationMs: number,
  dailyDate?: string,
  utcToday = new Date().toISOString().slice(0, 10),
): VerifiedRun {
  if (!Number.isInteger(serverDurationMs) || serverDurationMs < 1 || serverDurationMs > 7_200_000) {
    throw new Error('Ungültige Spieldauer.');
  }
  if (config.mode === 'time' && (config.duration !== 60 && config.duration !== 120)) {
    throw new Error('Ungültige Zeitvorgabe.');
  }
  if (config.mode === 'time' && serverDurationMs > (config.duration! + 5) * 1000) {
    throw new Error('Die Zeitvorgabe wurde überschritten.');
  }
  if (config.mode === 'daily' && dailyDate !== utcToday) {
    throw new Error('Die Daily Challenge ist abgelaufen.');
  }
  if (!questions.length || questions.length > 500 || !answers.length || answers.length > questions.length) {
    throw new Error('Ungültige Fragen- oder Antwortanzahl.');
  }
  if (config.mode === 'daily' && questions.length !== 10) throw new Error('Ungültige Daily-Fragenliste.');

  const rules = rulesFor(config);
  let score = 0;
  let correct = 0;
  let combo = 0;
  let bestCombo = 0;
  let totalAnswerMs = 0;
  const countriesPlayed: string[] = [];

  answers.forEach((answer, index) => {
    const question = questions[index];
    const country = question && COUNTRY_BY_ISO[question.iso];
    if (!country) throw new Error('Die Fragenliste enthält ein ungültiges Land.');
    if (!Number.isFinite(answer.seconds) || answer.seconds < 0 || answer.seconds > serverDurationMs / 1000 + 5) {
      throw new Error('Ungültige Antwortzeit.');
    }
    if (!Number.isInteger(answer.hintsUsed) || answer.hintsUsed < 0 || answer.hintsUsed > rules.hints) {
      throw new Error('Ungültige Anzahl verwendeter Hinweise.');
    }

    let isAnswerCorrect = false;
    if (answer.guessType === 'skip') {
      if (answer.guess !== null) throw new Error('Ungültige übersprungene Antwort.');
    } else if (answer.guessType === 'choice') {
      if (!rules.choices || !question.options || !answer.guess || !question.options.includes(answer.guess)) {
        throw new Error('Ungültige Antwortauswahl.');
      }
      isAnswerCorrect = answer.guess === country.iso;
    } else if (answer.guessType === 'text') {
      if (typeof answer.guess !== 'string' || answer.guess.length > 128) throw new Error('Ungültige Texteingabe.');
      isAnswerCorrect = isCorrect(answer.guess, country, rules.exact);
    } else {
      throw new Error('Ungültiger Antworttyp.');
    }

    if (isAnswerCorrect) {
      score += scoreFor({
        difficulty: config.difficulty,
        combo,
        seconds: answer.seconds,
        hintsUsed: answer.hintsUsed,
        choices: !!question.options?.length,
      });
      correct++;
      combo++;
      bestCombo = Math.max(bestCombo, combo);
    } else {
      combo = 0;
    }
    totalAnswerMs += answer.seconds * 1000;
    countriesPlayed.push(country.iso);
  });

  if (totalAnswerMs > serverDurationMs + answers.length * 5_000 + 15_000) {
    throw new Error('Antwortzeiten passen nicht zur Spieldauer.');
  }
  if (score > 1_000_000) throw new Error('Punktzahl überschreitet das zulässige Maximum.');

  return {
    score,
    correct,
    totalQuestions: answers.length,
    bestCombo,
    durationMs: serverDurationMs,
    averageAnswerMs: Math.round(totalAnswerMs / answers.length),
    countriesPlayed: [...new Set(countriesPlayed)],
  };
}
