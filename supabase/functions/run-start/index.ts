import { Question, QuestionStream, rulesFor, buildFixedQuestions } from '../../../src/lib/game.ts';
import { authenticate, requireUuid } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse, readJson } from '../_shared/http.ts';
import { parseRequestConfig, StoredQuestion } from '../_shared/game.ts';

function publicQuestions(questions: Question[]): StoredQuestion[] {
  return questions.map((question) => ({
    iso: question.country.iso,
    ...(question.options ? { options: question.options.map((option) => option.iso) } : {}),
  }));
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse({}, 200);
  if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

  try {
    const { admin, user } = await authenticate(request);
    const body = await readJson(request);
    const clientRunId = requireUuid(body.clientRunId, 'Run-ID');
    const config = parseRequestConfig(body.config);
    const rules = rulesFor(config);

    let questions: Question[];
    if (rules.maxQuestions !== null) {
      questions = buildFixedQuestions(config, rules);
    } else {
      const stream = new QuestionStream(config, rules);
      questions = [];
      for (let index = 0; index < 500; index++) {
        const question = stream.next(1 + Math.floor(index / 4));
        if (!question) break;
        questions.push(question);
      }
    }
    if (!questions.length) throw new ApiError('Für diese Auswahl sind keine Fragen verfügbar.');

    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const { data, error } = await admin.rpc('create_game_run', {
      p_user_id: user.id,
      p_client_run_id: clientRunId,
      p_config: config,
      p_question_set: publicQuestions(questions),
      p_expires_at: expiresAt,
    });
    if (error) {
      if (error.message.includes('rate limit')) throw new ApiError('Zu viele neue Runden. Bitte versuche es später erneut.', 429);
      if (error.message.includes('already used')) throw new ApiError('Diese Run-ID wurde bereits verwendet.', 409);
      throw error;
    }
    const session = data?.[0];
    if (!session) throw new Error('Run-Session wurde nicht angelegt.');

    return jsonResponse({
      sessionId: session.id,
      expiresAt: session.expires_at,
      config,
      questionCount: rules.maxQuestions === null ? null : questions.length,
      question: Array.isArray(session.question_set) ? session.question_set[0] : null,
    });
  } catch (error) {
    return handleError(error);
  }
});
