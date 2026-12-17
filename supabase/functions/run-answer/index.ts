import { verifyOnlineAnswer } from '../../../src/lib/runValidation.ts';
import { COUNTRY_BY_ISO } from '../../../src/data/countries.ts';
import { authenticateClaims, enforceRateLimit, requireUuid } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse, readJson, runOverError, serverTiming } from '../_shared/http.ts';
import { parseQuestionList, parseStoredConfig, toPublicAnswerResult } from '../_shared/game.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse({}, 200);
  if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

  const timing = serverTiming();
  try {
    const { admin, user } = await authenticateClaims(request);
    timing.mark('auth');
    let sessionId: string;
    let index: number;
    let input: { guessType: 'text' | 'choice' | 'skip'; guess: string | null };
    try {
      const body = await readJson(request);
      sessionId = requireUuid(body.sessionId, 'Run-ID');
      if (!Number.isInteger(body.index) || (body.index as number) < 0 || (body.index as number) >= 500) {
        throw new ApiError('Ungültiger Fragenindex.');
      }
      const guessType = body.guessType;
      if (guessType !== 'text' && guessType !== 'choice' && guessType !== 'skip') throw new ApiError('Ungültiger Antworttyp.');
      const guess = body.guess;
      if (guess !== null && (typeof guess !== 'string' || guess.length > 128)) throw new ApiError('Ungültige Antwort.');
      index = body.index as number;
      input = { guessType, guess };
    } catch (error) {
      await enforceRateLimit(admin, user.id, 'run-answer');
      throw error;
    }

    const { data: sessions, error: sessionError } = await admin.rpc('get_run_answer_context', {
      p_run_id: sessionId,
      p_user_id: user.id,
    });
    if (sessionError) {
      if (sessionError.message.includes('rate limit exceeded')) {
        throw new ApiError('Zu viele Anfragen. Bitte warte einen Moment und versuche es erneut.', 429);
      }
      throw sessionError;
    }
    timing.mark('context');
    const session = sessions?.[0];
    if (!session) throw new ApiError('Run-Session wurde nicht gefunden.', 404);
    if (session.status !== 'started' || new Date(session.expires_at).getTime() <= Date.now()) throw new ApiError('Run-Session ist abgelaufen.', 410);

    if (index < session.current_index) {
      const question = parseQuestionList(session.question_set)[index];
      const answerCountry = question && COUNTRY_BY_ISO[question.answerIso];
      if (!answerCountry) throw new Error('Die gespeicherte Frage enthält ein ungültiges Land.');
      const { data: previous, error: duplicateError } = await admin.rpc('record_game_answer', {
        p_run_id: session.id,
        p_user_id: user.id,
        p_answer_index: index,
        p_input: input,
        p_result: {},
        p_correct: false,
        p_score_gain: 0,
        p_combo: 0,
        p_best_combo: 0,
        p_answer_ms: 0,
      });
      if (duplicateError) throw new ApiError('Diese Antwort wurde bereits mit anderen Daten übermittelt.', 409);
      timing.mark('record');
      return jsonResponse(toPublicAnswerResult(previous, index, answerCountry), 200, timing.header());
    }
    if (index !== session.current_index) throw new ApiError('Die Antworten müssen in der richtigen Reihenfolge erfolgen.', 409);

    const config = parseStoredConfig(session.config);
    const questions = parseQuestionList(session.question_set);
    const question = questions[index];
    if (!question) throw new ApiError('Keine weitere Frage verfügbar.', 409);
    const elapsedMs = Math.max(0, Date.now() - new Date(session.question_started_at).getTime());
    const verified = verifyOnlineAnswer(
      config,
      question,
      input,
      session.hint_count,
      session.current_combo,
      session.score_total,
      session.best_combo,
      elapsedMs,
    );
    const answerCountry = COUNTRY_BY_ISO[question.answerIso];
    if (!answerCountry) throw new Error('Die gespeicherte Frage enthält ein ungültiges Land.');
    const result = toPublicAnswerResult({
      index,
      correct: verified.correct,
      gained: verified.gained,
      score: verified.score,
      combo: verified.combo,
      bestCombo: verified.bestCombo,
      answerMs: verified.answerMs,
    }, index, answerCountry);
    const { data, error } = await admin.rpc('record_game_answer', {
      p_run_id: session.id,
      p_user_id: user.id,
      p_answer_index: index,
      p_input: input,
      p_result: result,
      p_correct: verified.correct,
      p_score_gain: verified.gained,
      p_combo: verified.combo,
      p_best_combo: verified.bestCombo,
      p_answer_ms: verified.answerMs,
    });
    if (error) {
      const over = runOverError(error.message);
      if (over) throw over;
      if (error.message.includes('expired')) throw new ApiError('Run-Session ist abgelaufen.', 410);
      if (error.message.includes('index')) throw new ApiError('Diese Antwort wurde bereits übermittelt.', 409);
      throw error;
    }
    timing.mark('record');
    return jsonResponse(toPublicAnswerResult(data, index, answerCountry), 200, timing.header());
  } catch (error) {
    return handleError(error);
  }
});
