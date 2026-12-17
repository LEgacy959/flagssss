import assert from 'node:assert/strict';
import { it } from 'node:test';
import { expectedOnlineMs, onlineTimings, parseServerTiming, recordOnlineTiming, resetOnlineTimings } from './onlineTiming.ts';

it('reads the total server time from a Server-Timing header', () => {
  assert.equal(parseServerTiming('auth;dur=80.5, context;dur=40, record;dur=30.1, total;dur=151.2'), 151.2);
  assert.equal(parseServerTiming('total;desc="x";dur=12'), 12);
  assert.equal(parseServerTiming('auth;dur=80'), null);
  assert.equal(parseServerTiming('total;dur=-5'), null);
  assert.equal(parseServerTiming('total;dur=abc'), null);
  assert.equal(parseServerTiming(null), null);
  assert.equal(parseServerTiming('x'.repeat(2000)), null);
});

it('separates network time from server time and smooths the estimate', () => {
  resetOnlineTimings();
  assert.equal(expectedOnlineMs('run-next', 500), 500);
  const first = recordOnlineTiming('run-next', 400, 'flag;dur=5, total;dur=150', true);
  assert.deepEqual(first, { call: 'run-next', ok: true, totalMs: 400, serverMs: 150, networkMs: 250 });
  recordOnlineTiming('run-next', 200, null, true);
  // 0.7 * 400 + 0.3 * 200
  assert.equal(expectedOnlineMs('run-next', 500), 340);
  // Failed calls are logged but do not change the estimate.
  recordOnlineTiming('run-next', 9000, null, false);
  assert.equal(expectedOnlineMs('run-next', 500), 340);
  assert.equal(onlineTimings().length, 3);
  assert.equal(onlineTimings()[1].networkMs, null);
  recordOnlineTiming('run-answer', 10, null, true);
  assert.equal(expectedOnlineMs('run-answer', 500), 100, 'clamped to at least 100 ms');
  resetOnlineTimings();
});
