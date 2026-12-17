import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createServer } from 'vite';

const SESSION = '223e4567-e89b-42d3-a456-426614174000';
const FLAG = 'data:image/png;base64,iVBORw0KGgo=';
const QUESTION = { id: '00000000-0000-4000-8000-000000000002', flagData: FLAG, continent: 'EU' };
const ANSWER = { index: 0, correct: true, gained: 150, score: 150, combo: 1, bestCombo: 1, answerMs: 900, answerCountry: { de: 'Deutschland', en: 'Germany' } };

it('retries idempotent game requests once after transient failures and never after final answers', async () => {
  const originalFetch = globalThis.fetch;
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true }, appType: 'custom',
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key'),
    },
  });
  try {
    const [{ supabase }, service, timing] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'),
      vite.ssrLoadModule('/src/services/onlineRunService.ts'),
      vite.ssrLoadModule('/src/lib/onlineTiming.ts'),
    ]);
    assert.ok(supabase);
    supabase.auth.getSession = async () => ({ data: { session: { access_token: 'token-a' } }, error: null });

    const bodies: unknown[] = [];
    let replies: (() => Response | Promise<Response>)[] = [];
    globalThis.fetch = async (input, init) => {
      const rawBody = init?.body ?? (input instanceof Request ? await input.clone().text() : null);
      bodies.push(rawBody ? JSON.parse(String(rawBody)) : null);
      const reply = replies.shift();
      assert.ok(reply, 'unexpected request');
      return reply();
    };
    const networkDown = () => Promise.reject(new TypeError('Failed to fetch'));
    const answer = () => Response.json(ANSWER, { headers: { 'Server-Timing': 'auth;dur=50, total;dur=120' } });

    // Network failure, then success: the identical answer is sent twice, the server stores it once.
    timing.resetOnlineTimings();
    replies = [networkDown, answer];
    const result = await service.submitOnlineAnswer(SESSION, 0, 'text', 'Deutschland');
    assert.equal(result.correct, true);
    assert.deepEqual(bodies, [
      { sessionId: SESSION, index: 0, guessType: 'text', guess: 'Deutschland' },
      { sessionId: SESSION, index: 0, guessType: 'text', guess: 'Deutschland' },
    ]);
    const timings = timing.onlineTimings();
    assert.equal(timings.length, 2);
    assert.equal(timings[0].ok, false);
    assert.equal(timings[1].serverMs, 120, 'server time read from the Server-Timing header');

    // A 5xx answer is retried once, then reported.
    bodies.length = 0;
    replies = [() => Response.json({ error: 'x' }, { status: 503 }), () => Response.json({ error: 'x' }, { status: 500 })];
    await assert.rejects(service.submitOnlineAnswer(SESSION, 1, 'skip', null));
    assert.equal(bodies.length, 2);

    // 4xx answers are final: no retry.
    bodies.length = 0;
    replies = [() => Response.json({ error: 'Diese Antwort wurde bereits mit anderen Daten übermittelt.' }, { status: 409 })];
    await assert.rejects(service.submitOnlineAnswer(SESSION, 1, 'text', 'Frankreich'));
    assert.equal(bodies.length, 1);

    // The end of the round is final as well and arrives as OnlineRunOverError.
    bodies.length = 0;
    replies = [() => Response.json({ error: 'Die Zeit ist abgelaufen. Die Runde ist beendet.', code: 'run-over' }, { status: 409 })];
    await assert.rejects(service.submitOnlineAnswer(SESSION, 2, 'skip', null), (error: unknown) => error instanceof service.OnlineRunOverError);
    assert.equal(bodies.length, 1);

    // run-next: re-issuing the same question is safe, so it is retried as well.
    bodies.length = 0;
    replies = [networkDown, () => Response.json({ index: 1, question: QUESTION })];
    const question = await service.markOnlineQuestionReady(SESSION, 1);
    assert.equal(question.country.iso, QUESTION.id);
    assert.deepEqual(bodies, [{ sessionId: SESSION, index: 1 }, { sessionId: SESSION, index: 1 }]);

    // run-submit is not retried automatically.
    bodies.length = 0;
    replies = [networkDown];
    await assert.rejects(service.submitOnlineRun(SESSION));
    assert.equal(bodies.length, 1);
    assert.equal(service.isRetryableError(new Error('x')), false);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});
