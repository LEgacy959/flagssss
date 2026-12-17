import assert from 'node:assert/strict';
import { it } from 'node:test';
import { clearFlagCache, flagImageData } from './game.ts';
import { corsHeaders, jsonResponse, serverTiming } from './http.ts';

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

it('caches downloaded flags per country and never caches a failed download', async () => {
  const originalFetch = globalThis.fetch;
  const requested: string[] = [];
  let fail = true;
  globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    requested.push(url);
    if (fail) return new Response('nope', { status: 503 });
    return new Response(PNG, { headers: { 'content-type': 'image/png' } });
  };
  try {
    clearFlagCache();
    await assert.rejects(flagImageData('de'), /Die Flagge konnte nicht geladen werden/);
    fail = false;
    const first = await flagImageData('de');
    assert.match(first, /^data:image\/png;base64,/);
    assert.equal(await flagImageData('de'), first);
    assert.equal(await flagImageData('de'), first);
    assert.deepEqual(requested, ['https://flagcdn.com/w640/de.png', 'https://flagcdn.com/w640/de.png'], 'downloaded once after the failure');
    await flagImageData('fr');
    assert.equal(requested.length, 3);
    await assert.rejects(flagImageData('zz'), /ungültiges Land/);
    assert.equal(requested.length, 3, 'unknown countries are not downloaded');
  } finally {
    globalThis.fetch = originalFetch;
    clearFlagCache();
  }
});

it('reports processing steps as Server-Timing and lets browsers cache the preflight', async () => {
  let clock = 100;
  const timing = serverTiming(() => clock);
  clock = 180.25;
  timing.mark('auth');
  clock = 200;
  timing.mark('record');
  assert.deepEqual(timing.header(), { 'Server-Timing': 'auth;dur=80.3, record;dur=19.8, total;dur=100.0' });

  const response = jsonResponse({ ok: true }, 200, timing.header());
  assert.equal(response.headers.get('server-timing'), 'auth;dur=80.3, record;dur=19.8, total;dur=100.0');
  assert.equal(response.headers.get('access-control-expose-headers'), 'server-timing');
  assert.equal(response.headers.get('access-control-max-age'), '86400');
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(new Response(null, { headers: corsHeaders }).headers.get('access-control-allow-origin'), '*');
  // Extra headers cannot replace the JSON content type.
  assert.equal(jsonResponse({}, 200, { 'Content-Type': 'text/html' }).headers.get('content-type'), 'application/json');
});
