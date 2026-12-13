import { Question, QuestionStream, rulesFor, buildFixedQuestions } from '../../../src/lib/game.ts';
import { authenticate, requireUuid } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse, readJson } from '../_shared/http.ts';
import { flagImageData, parseQuestionList, parseRequestConfig, toPublicQuestion, toStoredQuestions } from '../_shared/game.ts';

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
    // Load the first flag before the session exists: the Time Attack window starts with the session,
    // so a slow flag fetch must not consume playing time.
    const firstFlag = await flagImageData(questions[0].country.iso);

    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const storedQuestions = toStoredQuestions(questions);
    const { data, error } = await admin.rpc('create_game_run', {
      p_user_id: user.id,
      p_client_run_id: clientRunId,
      p_config: config,
      p_question_set: storedQuestions,
      p_expires_at: expiresAt,
    });
    if (error) {
      if (error.message.includes('rate limit')) throw new ApiError('Zu viele neue Runden. Bitte versuche es später erneut.', 429);
      if (error.message.includes('already used')) throw new ApiError('Diese Run-ID wurde bereits verwendet.', 409);
      throw error;
    }
    const session = data?.[0];
    if (!session) throw new Error('Run-Session wurde nicht angelegt.');
    const persistedQuestions = parseQuestionList(session.question_set);
    const firstQuestion = persistedQuestions[0];
    if (!firstQuestion) throw new Error('Die gespeicherte Fragenliste ist leer.');
    if (firstQuestion.answerIso !== questions[0].country.iso) throw new Error('Die gespeicherte Fragenliste passt nicht zur Runde.');
    const question = toPublicQuestion(firstQuestion, firstFlag);
    // Remaining Time Attack time, measured from the server-side session start.
    const limitMs = rules.timeLimit === null ? null : rules.timeLimit * 1000;
    const endsInMs = limitMs === null
      ? null
      : Math.max(0, Math.min(limitMs, limitMs - (Date.now() - new Date(session.created_at).getTime())));

    return jsonResponse({
      sessionId: session.id,
      expiresAt: session.expires_at,
      config,
      questionCount: rules.maxQuestions === null ? null : questions.length,
      endsInMs,
      question,
    });
  } catch (error) {
    return handleError(error);
  }
});
