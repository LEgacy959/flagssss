import { verifyOnlineAnswer } from '../../../src/lib/runValidation.ts';
import { authenticate, enforceRateLimit, requireUuid } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse, readJson } from '../_shared/http.ts';
import { parseQuestionList, parseStoredConfig } from '../_shared/game.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse({}, 200);
  if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

  try {
    const { admin, user } = await authenticate(request);
    await enforceRateLimit(admin, user.id, 'run-answer');
    const body = await readJson(request);
    const sessionId = requireUuid(body.sessionId, 'Run-ID');
    if (!Number.isInteger(body.index) || (body.index as number) < 0 || (body.index as number) >= 500) throw new ApiError('Ungültiger Fragenindex.');
    if (body.guessType !== 'text' && body.guessType !== 'choice' && body.guessType !== 'skip') throw new ApiError('Ungültiger Antworttyp.');
    if (body.guess !== null && (typeof body.guess !== 'string' || body.guess.length > 128)) throw new ApiError('Ungültige Antwort.');
    const index = body.index as number;
    const input = { guessType: body.guessType, guess: body.guess };

    const { data: session, error: sessionError } = await admin
      .from('run_sessions')
      .select('id, user_id, config, question_set, status, expires_at, current_index, current_combo, score_total, best_combo, hint_count, question_started_at')
      .eq('id', sessionId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) throw new ApiError('Run-Session wurde nicht gefunden.', 404);
    if (session.status !== 'started' || new Date(session.expires_at).getTime() <= Date.now()) throw new ApiError('Run-Session ist abgelaufen.', 410);

    if (index < session.current_index) {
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
      return jsonResponse(previous);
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
    const result = {
      index,
      correct: verified.correct,
      gained: verified.gained,
      score: verified.score,
      combo: verified.combo,
      bestCombo: verified.bestCombo,
      answerMs: verified.answerMs,
    };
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
      if (error.message.includes('expired')) throw new ApiError('Run-Session ist abgelaufen.', 410);
      if (error.message.includes('index')) throw new ApiError('Diese Antwort wurde bereits übermittelt.', 409);
      throw error;
    }
    return jsonResponse(data);
  } catch (error) {
    return handleError(error);
  }
});
