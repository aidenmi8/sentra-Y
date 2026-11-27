import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/cable-layer.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
});
const { createCableLayer } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const timestamp = '2026-06-12T20:00:00.000Z';
const feature = {
  type: 'Feature',
  geometry: { type: 'MultiLineString', coordinates: [[[0, 35], [5, 39]]] },
  properties: {
    id: 'test-cable', name: 'Test cable', status: 'operational', status_basis: 'test:in_service',
    rfs: null, rfs_year: null, length: null, owners: null, suppliers: null, url: null, notes: null,
    landing_point_count: 0, landing_countries: '', source: 'Fixture', source_url: 'https://example.com/',
  },
};

function feed(features = [feature], overrides = {}) {
  return {
    type: 'FeatureCollection', features, timestamp, degraded: false, unresolved: [],
    summary: { total: features.length, operational: features.length, under_construction: 0, planned: 0, not_operational: 0 },
    not_operational_source: null, source: 'Fixture', source_url: 'https://example.com/', ...overrides,
  };
}

function harness(...responses) {
  const states = [];
  const requests = [];
  let hidden = false;
  return {
    states,
    requests,
    hide() { hidden = true; },
    show() { hidden = false; return this.layer.visibilityChanged(); },
    current() { return states.at(-1); },
    layer: createCableLayer({
      isHidden: () => hidden,
      onChange: state => states.push(state),
      fetcher: (url, options) => {
        requests.push({ url, options });
        const respond = responses.shift();
        assert(respond, 'unexpected cable request');
        return respond();
      },
    }),
  };
}

const ok = payload => () => Response.json(payload);
const unavailable = () => Response.json({ error: 'Submarine cable source unavailable' }, { status: 502 });

test('cold outage is a failure, and a manual retry can recover', async () => {
  const h = harness(unavailable, ok(feed()));
  const loading = h.layer.setEnabled(true);
  assert.deepEqual(h.current(), { phase: 'loading', snapshot: null });
  await loading;
  assert.deepEqual(h.current(), { phase: 'failed', snapshot: null });

  await h.layer.retry();
  assert.equal(h.current().phase, 'ready');
  assert.deepEqual(h.current().snapshot.features, [feature]);
  assert.deepEqual(h.requests.map(r => r.url), ['/api/cables', '/api/cables']);
  assert(h.requests.every(r => r.options.cache === 'no-store'));
});

test('hidden activation is deferred until visible and still enabled', async () => {
  const h = harness(ok(feed()));
  h.hide();
  await h.layer.setEnabled(true);
  assert.equal(h.current().phase, 'deferred');
  assert.equal(h.requests.length, 0);

  await h.layer.setEnabled(false);
  await h.show();
  assert.equal(h.requests.length, 0);
  h.hide();
  await h.layer.setEnabled(true);
  await h.show();
  await h.layer.visibilityChanged();
  assert.equal(h.current().phase, 'ready');
  assert.equal(h.requests.length, 1);
});

test('rapid toggles and refresh do not duplicate an in-flight request', async () => {
  const response = Promise.withResolvers();
  const h = harness(() => response.promise);
  const loading = h.layer.setEnabled(true);
  await h.layer.setEnabled(false);
  await h.layer.setEnabled(true);
  await h.layer.retry();
  assert.equal(h.requests.length, 1);

  response.resolve(Response.json(feed()));
  await loading;
  await h.layer.setEnabled(false);
  await h.layer.setEnabled(true);
  assert.equal(h.requests.length, 1, 'a successful layer does not fetch again on reactivation');
  assert.equal(h.current().phase, 'ready');
});

test('reenabling after a cold failure retries once', async () => {
  const h = harness(unavailable, ok(feed()));
  await h.layer.setEnabled(true);
  await h.layer.setEnabled(true);
  assert.equal(h.requests.length, 1, 'failure does not schedule a retry');
  await h.layer.setEnabled(false);
  await h.layer.setEnabled(true);
  assert.equal(h.requests.length, 2);
  assert.equal(h.current().phase, 'ready');
});

test('a confirmed empty feed is empty rather than failed', async () => {
  const h = harness(ok(feed([])));
  await h.layer.setEnabled(true);
  assert.equal(h.current().phase, 'empty');
  assert.deepEqual(h.current().snapshot.features, []);
});

test('server stale and partial results stay distinct and render usable geometry', async () => {
  const h = harness(ok(feed([feature], { stale: true, degraded: true })), ok(feed([feature], { degraded: true })));
  await h.layer.setEnabled(true);
  assert.equal(h.current().phase, 'stale');
  assert.deepEqual(h.current().snapshot.features, [feature]);
  await h.layer.retry();
  assert.equal(h.current().phase, 'partial');
  assert.deepEqual(h.current().snapshot.features, [feature]);
});

test('an older or degraded-empty result cannot overwrite the last good geometry', async () => {
  const old = feed([], { timestamp: '2026-06-11T20:00:00.000Z', stale: true, degraded: true });
  const partial = feed([], { timestamp: '2026-06-13T20:00:00.000Z', degraded: true });
  const h = harness(ok(feed()), ok(old), ok(partial));
  await h.layer.setEnabled(true);
  const good = h.current().snapshot;
  await h.layer.retry();
  assert.equal(h.current().phase, 'stale');
  assert.equal(h.current().snapshot, good);
  await h.layer.retry();
  assert.equal(h.current().phase, 'partial');
  assert.equal(h.current().snapshot, good);
});

test('refresh preserves last good data through network and malformed response failures', async () => {
  const offline = () => Promise.reject(new TypeError('offline'));
  const malformed = feed([{ type: 'Feature', geometry: null }]);
  const apiError = feed([], { error: 'unavailable' });
  const empty = feed([], { timestamp: '2026-06-13T20:00:00.000Z' });
  const h = harness(ok(feed()), offline, ok(malformed), ok(apiError), ok(empty));
  await h.layer.setEnabled(true);
  const good = h.current().snapshot;
  for (const _failure of ['network', 'malformed', 'API error']) {
    const refresh = h.layer.retry();
    assert.deepEqual(h.current(), { phase: 'loading', snapshot: good });
    await refresh;
    assert.deepEqual(h.current(), { phase: 'failed', snapshot: good }, _failure);
    assert.equal(h.current().snapshot.timestamp, timestamp);
  }
  await h.layer.retry();
  assert.equal(h.current().phase, 'empty', 'a later confirmed empty response can replace the snapshot');
});

test('disposal aborts the request and ignores a late completion', async () => {
  const response = Promise.withResolvers();
  const h = harness(() => response.promise);
  const loading = h.layer.setEnabled(true);
  h.layer.dispose();
  assert.equal(h.requests[0].options.signal.aborted, true);
  response.resolve(Response.json(feed()));
  await loading;
  await h.layer.retry();
  assert.deepEqual(h.states.map(s => s.phase), ['loading']);
  assert.equal(h.requests.length, 1);
});
