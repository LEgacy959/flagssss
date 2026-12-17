import { authenticateClaims, enforceRateLimit, requireUuid } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse, readJson, runOverError, serverTiming } from '../_shared/http.ts';
import { flagImageData, parseQuestionList, toPublicQuestion } from '../_shared/game.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse({}, 200);
  if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

  const timing = serverTiming();
  try {
    const { admin, user } = await authenticateClaims(request);
    timing.mark('auth');
    await enforceRateLimit(admin, user.id, 'run-next');
    timing.mark('limit');
    const body = await readJson(request);
    const sessionId = requireUuid(body.sessionId, 'Run-ID');
    if (typeof body.index !== 'number' || !Number.isInteger(body.index) || body.index < 0 || body.index >= 500) {
      throw new ApiError('Ungültiger Fragenindex.');
    }

    const { data, error } = await admin.rpc('issue_game_question', {
      p_run_id: sessionId,
      p_user_id: user.id,
      p_question_index: body.index,
    });
    if (error) {
      const over = runOverError(error.message);
      if (over) throw over;
      if (error.message.includes('expired')) throw new ApiError('Run-Session ist abgelaufen.', 410);
      if (error.message.includes('index')) throw new ApiError('Die nächste Frage ist noch nicht verfügbar.', 409);
      throw error;
    }
    timing.mark('db');
    if (!data || data.index !== body.index || !data.question) throw new Error('Der Server hat keine gültige Frage ausgegeben.');
    const [question] = parseQuestionList([data.question], body.index as number);
    const flagData = await flagImageData(question.answerIso);
    timing.mark('flag');
    return jsonResponse({
      index: data.index,
      question: toPublicQuestion(question, flagData),
    }, 200, timing.header());
  } catch (error) {
    return handleError(error);
  }
});
