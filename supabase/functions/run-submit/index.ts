import { authenticate, enforceRateLimit, requireUuid } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse, readJson } from '../_shared/http.ts';
import { parseQuestionList, parseStoredConfig } from '../_shared/game.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse({}, 200);
  if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

  try {
    const { admin, user } = await authenticate(request);
    await enforceRateLimit(admin, user.id, 'run-submit');
    const body = await readJson(request);
    const sessionId = requireUuid(body.sessionId, 'Run-ID');
    const { data: session, error: sessionError } = await admin
      .from('run_sessions')
      .select('id, user_id, config, question_set, status, created_at, expires_at, current_index, score_total, correct_total, best_combo, answer_ms_total, answer_log')
      .eq('id', sessionId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) throw new ApiError('Run-Session wurde nicht gefunden.', 404);

    if (session.status === 'submitted') {
      const { data: existing, error: existingError } = await admin
        .from('game_runs')
        .select('id, submitted_at, score, correct, total_questions, duration_ms')
        .eq('id', sessionId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing) return jsonResponse({ verified: true, duplicate: true, result: existing });
      throw new Error('Abgeschlossene Run-Session ohne Ergebnis.');
    }
    if (session.status !== 'started' || new Date(session.expires_at).getTime() <= Date.now()) {
      throw new ApiError('Run-Session ist abgelaufen.', 410);
    }

    const questionIndex = Number(session.current_index);
    if (!Number.isInteger(questionIndex) || questionIndex < 1 || questionIndex > 500) {
      throw new ApiError('Es gibt noch keine verifizierten Antworten für diese Runde.');
    }
    if (!Array.isArray(session.answer_log) || session.answer_log.length !== questionIndex) {
      throw new Error('Gespeicherte Antworten passen nicht zur Runde.');
    }
    const config = parseStoredConfig(session.config);
    const questions = parseQuestionList(session.question_set);
    if (questionIndex > questions.length) throw new Error('Die verifizierte Antwortzahl überschreitet die Fragenliste.');

    const durationMs = Math.max(1, Date.now() - new Date(session.created_at).getTime());
    if (durationMs > 7_200_000) throw new ApiError('Die Runde hat die maximale Dauer überschritten.', 410);
    if (config.mode === 'time' && durationMs > (config.duration! + 5) * 1000) {
      throw new ApiError('Die Zeitvorgabe wurde überschritten.');
    }
    const dailyDate = config.mode === 'daily' ? config.daily : undefined;
    if (dailyDate && dailyDate !== new Date().toISOString().slice(0, 10)) throw new ApiError('Die Daily Challenge ist abgelaufen.', 410);

    const score = Number(session.score_total);
    const correct = Number(session.correct_total);
    const bestCombo = Number(session.best_combo);
    const answerMs = Number(session.answer_ms_total);
    if (!Number.isSafeInteger(score) || !Number.isInteger(correct) || !Number.isInteger(bestCombo) || !Number.isSafeInteger(answerMs)) {
      throw new Error('Gespeicherte Rundensummen sind ungültig.');
    }
    const averageAnswerMs = Math.round(answerMs / questionIndex);
    const countriesPlayed = [...new Set(questions.slice(0, questionIndex).map((question) => question.iso))];
    const { data: result, error: finalizeError } = await admin.rpc('finalize_game_run', {
      p_run_id: session.id,
      p_user_id: user.id,
      p_mode: config.mode,
      p_continent: config.continent ?? null,
      p_difficulty: config.difficulty,
      p_score: score,
      p_correct: correct,
      p_total_questions: questionIndex,
      p_best_combo: bestCombo,
      p_duration_ms: durationMs,
      p_avg_answer_ms: averageAnswerMs,
      p_countries_played: countriesPlayed,
      p_daily_date: dailyDate ?? null,
    });
    if (finalizeError) {
      if (finalizeError.message.includes('expired')) throw new ApiError('Run-Session ist abgelaufen.', 410);
      throw finalizeError;
    }
    return jsonResponse({ verified: true, duplicate: false, result: result?.[0] ?? null });
  } catch (error) {
    return handleError(error);
  }
});
