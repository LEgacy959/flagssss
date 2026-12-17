import { Continent, COUNTRIES } from '../data/countries';
import { isCorrect } from './match';

/**
 * What the client can know about an online answer before run-answer replies. Online questions
 * reveal only the continent, never the country, so a correct answer cannot be predicted:
 * - 'skipped': no answer given, always counts as wrong.
 * - 'wrong': the guess matches no country of that continent under the server's rules (isCorrect).
 * - 'unknown': only the server can decide.
 * The prediction only drives the immediate feedback; score, combo, lives and XP come from the server.
 */
export type PredictedOutcome = 'skipped' | 'wrong' | 'unknown';

export function predictOnlineAnswer(guess: string | null, continent: Continent, exact: boolean): PredictedOutcome {
  if (guess === null) return 'skipped';
  return COUNTRIES.some((country) => country.continent === continent && isCorrect(guess, country, exact)) ? 'unknown' : 'wrong';
}
