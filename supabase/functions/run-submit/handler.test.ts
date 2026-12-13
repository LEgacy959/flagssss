import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { createServer } from 'vite';

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';
const RUN_ID = '223e4567-e89b-42d3-a456-426614174000';

interface Scenario {
  anonymous?: boolean;
  status?: 'started' | 'submitted';
  answered?: number;
  storedXp?: number | null;
  failXpLookup?: boolean;
  finalizeError?: string;
  /** Time Attack round of 60 s, submitted this many ms after the session start. */
  timeAttackSubmittedAfterMs?: number;
}

function setup(scenario: Scenario) {
  const calls: { path: string; body: unknown }[] = [];
  const answered = scenario.answered ?? 20;
  const session = {
    id: RUN_ID,
    user_id: USER_ID,
    config: scenario.timeAttackSubmittedAfterMs === undefined
      ? { mode: 'world', difficulty: 'hard', includeTerritories: false }
      : { mode: 'time', difficulty: 'hard', includeTerritories: false, duration: 60 },
    question_set: Array.from({ length: 20 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, answerIso: 'de', continent: 'EU',
    })),
    status: scenario.status ?? 'started',
    created_at: new Date(Date.now() - (scenario.timeAttackSubmittedAfterMs ?? 60_000)).toISOString(),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    current_index: answered,
    score_total: 2000,
    correct_total: 20,
    best_combo: 20,
    answer_ms_total: answered * 1000,
    answer_log: Array.from({ length: answered }, () => ({})),
  };
  const runRow = { run_id: RUN_ID, id: RUN_ID, submitted_at: new Date().toISOString(), score: 2000, correct: 20, total_questions: 20, duration_ms: 60_000 };
  const admin = createClient('https://example.test', 'server-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        calls.push({ path: url.pathname, body });
        if (url.pathname === '/rest/v1/run_sessions') {
          assert.equal(url.searchParams.get('user_id'), `eq.${USER_ID}`);
          return Response.json([session]);
        }
        if (url.pathname === '/rest/v1/game_runs') return Response.json([runRow]);
        if (url.pathname === '/rest/v1/rpc/finalize_game_run') {
          if (scenario.finalizeError) return Response.json({ message: scenario.finalizeError }, { status: 400 });
          return Response.json([runRow]);
        }
        if (url.pathname === '/rest/v1/rpc/get_verified_run_xp') {
          if (scenario.failXpLookup) return Response.json({ message: 'function unavailable' }, { status: 404 });
          return Response.json(scenario.storedXp === undefined ? 442 : scenario.storedXp);
        }
        return Response.json({ message: `unexpected ${url.pathname}` }, { status: 500 });
      },
    },
  });
  const user = { id: USER_ID, is_anonymous: scenario.anonymous ?? false };
  return { admin, user, calls };
}

it('run-submit finalizes from server state and reports only ledger XP of regular accounts', async () => {
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true }, appType: 'custom',
    resolve: { alias: [{ find: 'npm:@supabase/supabase-js@2.120.0', replacement: '@supabase/supabase-js' }] },
  });
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const { createRunSubmitHandler } = await vite.ssrLoadModule('/supabase/functions/run-submit/handler.ts');
    const submit = async (scenario: Scenario, body: Record<string, unknown> = { sessionId: RUN_ID }) => {
      const context = setup(scenario);
      const handler = createRunSubmitHandler({
        authenticate: async () => ({ admin: context.admin, user: context.user }),
        enforceRateLimit: async () => undefined,
      });
      const response = await handler(new Request('https://example.test/functions/v1/run-submit', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      }));
      return { response, json: await response.json(), calls: context.calls };
    };
    const paths = (calls: { path: string }[]) => calls.map((call) => call.path);

    // Regular account: totals come from the stored session; forged client values are ignored.
    const regular = await submit({}, { sessionId: RUN_ID, xp: 99_999, score: 1_000_000, correct: 20 });
    assert.equal(regular.response.status, 200);
    assert.equal(regular.json.xp, 442);
    assert.equal(regular.json.duplicate, false);
    const finalize = regular.calls.find((call) => call.path === '/rest/v1/rpc/finalize_game_run')!.body as Record<string, unknown>;
    assert.equal(finalize.p_user_id, USER_ID);
    assert.equal(finalize.p_mode, 'world');
    assert.equal(finalize.p_difficulty, 'hard');
    assert.equal(finalize.p_score, 2000);
    assert.equal(finalize.p_total_questions, 20);
    assert.deepEqual(regular.calls.find((call) => call.path === '/rest/v1/rpc/get_verified_run_xp')!.body, { p_run_id: RUN_ID, p_user_id: USER_ID });
    assert.equal(paths(regular.calls).includes('/rest/v1/rpc/award_verified_run_xp'), false);

    // Anonymous account: the run is finalized, but no XP is looked up or reported.
    const anonymous = await submit({ anonymous: true });
    assert.equal(anonymous.response.status, 200);
    assert.equal(anonymous.json.xp, null);
    assert.equal(paths(anonymous.calls).includes('/rest/v1/rpc/get_verified_run_xp'), false);

    // Repeated submit: no second finalization, the already stored XP is reported unchanged.
    const duplicate = await submit({ status: 'submitted' });
    assert.equal(duplicate.json.duplicate, true);
    assert.equal(duplicate.json.xp, 442);
    assert.equal(paths(duplicate.calls).includes('/rest/v1/rpc/finalize_game_run'), false);

    // Not eligible (no ledger entry): XP is reported as null, not as 0 or a client value.
    assert.equal((await submit({ storedXp: null })).json.xp, null);

    // Incomplete run: rejected before finalization.
    const incomplete = await submit({ answered: 5 });
    assert.equal(incomplete.response.status, 409);
    assert.equal(paths(incomplete.calls).includes('/rest/v1/rpc/finalize_game_run'), false);
    assert.equal((await submit({ finalizeError: 'incomplete fixed run' })).response.status, 409);

    // Answers after the last life (second barrier in award_verified_run_xp): a clear 409.
    const lives = await submit({ finalizeError: 'answers after the last life' });
    assert.equal(lives.response.status, 409);
    assert.match(lives.json.error, /nach dem letzten Leben/);

    // Time Attack submitted late (cold start, slow network): still finalized, duration capped at the window.
    for (const after of [62_000, 90_000]) {
      const late = await submit({ timeAttackSubmittedAfterMs: after });
      assert.equal(late.response.status, 200, `submitted after ${after} ms`);
      const body = late.calls.find((call) => call.path === '/rest/v1/rpc/finalize_game_run')!.body as Record<string, unknown>;
      assert.equal(body.p_mode, 'time');
      assert.equal(body.p_duration_ms, 60_000);
    }
    const quick = await submit({ timeAttackSubmittedAfterMs: 30_000 });
    const quickDuration = (quick.calls.find((call) => call.path === '/rest/v1/rpc/finalize_game_run')!.body as Record<string, number>).p_duration_ms;
    assert.ok(quickDuration >= 30_000 && quickDuration < 31_000);

    // A failing XP lookup is reported as an error instead of being hidden.
    const failed = await submit({ failXpLookup: true });
    assert.equal(failed.response.status, 500);
    assert.equal('xp' in failed.json, false);
  } finally {
    console.error = originalError;
    await vite.close();
  }
});
