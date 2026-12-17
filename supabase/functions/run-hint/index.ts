import { rulesFor } from '../../../src/lib/game.ts';
import { CONTINENTS, COUNTRY_BY_ISO } from '../../../src/data/countries.ts';
import { authenticateClaims, enforceRateLimit, requireUuid } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse, readJson } from '../_shared/http.ts';
import { parseQuestionList, parseStoredConfig } from '../_shared/game.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse({}, 200);
  if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

  try {
    const { admin, user } = await authenticateClaims(request);
    await enforceRateLimit(admin, user.id, 'run-hint');
    const body = await readJson(request);
    const sessionId = requireUuid(body.sessionId, 'Run-ID');
    if (!Number.isInteger(body.index) || (body.index as number) < 0 || (body.index as number) >= 500) throw new ApiError('Ungültiger Fragenindex.');

    const { data: session, error: sessionError } = await admin
      .from('run_sessions')
      .select('id, user_id, config, question_set, status, expires_at, current_index')
      .eq('id', sessionId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) throw new ApiError('Run-Session wurde nicht gefunden.', 404);

    const config = parseStoredConfig(session.config);
    const question = parseQuestionList(session.question_set)[body.index as number];
    const country = question && COUNTRY_BY_ISO[question.answerIso];
    if (!country) throw new ApiError('Keine Frage für diesen Hinweis gefunden.', 404);
    const maxHints = rulesFor(config).hints;
    const { data, error } = await admin.rpc('use_game_hint', {
      p_run_id: session.id,
      p_user_id: user.id,
      p_answer_index: body.index as number,
      p_max_hints: maxHints,
    });
    if (error) {
      if (error.message.includes('expired')) throw new ApiError('Run-Session ist abgelaufen.', 410);
      if (error.message.includes('hint limit')) throw new ApiError('Für diese Frage sind keine Hinweise mehr verfügbar.', 409);
      if (error.message.includes('index')) throw new ApiError('Die Frage hat sich bereits geändert.', 409);
      throw error;
    }
    if (typeof data !== 'number') throw new Error('Der Server hat keinen gültigen Hinweiszähler zurückgegeben.');
    const continent = CONTINENTS.find((item) => item.id === country.continent);
    const hint = data === 1
      ? { de: `Kontinent: ${continent?.de ?? ''}`, en: `Continent: ${continent?.en ?? ''}` }
      : data === 2
        ? { de: `Anfangsbuchstabe: ${country.de[0]} · ${country.de.length} Zeichen`, en: `First letter: ${country.en[0]} · ${country.en.length} letters` }
        : { de: `Name: ${country.de.slice(0, Math.ceil(country.de.length / 2))}…`, en: `Name: ${country.en.slice(0, Math.ceil(country.en.length / 2))}…` };
    return jsonResponse({ hintCount: data, hint });
  } catch (error) {
    return handleError(error);
  }
});
