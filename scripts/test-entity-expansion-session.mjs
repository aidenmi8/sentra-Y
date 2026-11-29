import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/entity-expansion-session.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
});
const { createEntityExpansionSession } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

function fixture() {
  const events = [];
  const requests = [];
  const session = createEntityExpansionSession(event => events.push(event), (path, init) => new Promise(resolve => {
    const url = new URL(path, 'https://example.test');
    requests.push({ params: url.searchParams, signal: init.signal, respond: resolve });
  }));
  return { session, requests, events };
}

function graph(label) {
  return { nodes: [{ label }], links: [] };
}

test('late success cannot reach a new selection, even when the request ignores abort', async () => {
  const a = fixture();
  const pendingA = a.session.expand('aircraft', 'REUSED', { icao24: 'abc123', registration: 'N123', model: 'A320' });
  assert.equal(a.requests[0].params.get('icao24'), 'abc123');
  assert.equal(a.requests[0].params.get('registration'), 'N123');
  assert.equal(a.requests[0].params.get('model'), 'A320');
  let finishA;
  a.requests[0].respond({ ok: true, json: () => new Promise(resolve => { finishA = resolve; }) });
  await Promise.resolve();
  a.session.dispose();
  assert.equal(a.requests[0].signal.aborted, true);

  const b = fixture();
  const pendingB = b.session.expand('aircraft', 'REUSED', { icao24: 'def456' });
  const result = graph('Aircraft B');
  b.requests[0].respond(Response.json(result));
  await pendingB;
  finishA(graph('Aircraft A'));
  await pendingA;
  assert.deepEqual(a.events, [{ phase: 'loading' }]);
  assert.deepEqual(b.events, [{ phase: 'loading' }, { phase: 'ready', key: 'aircraft:REUSED', data: result, loading: false }]);
});

test('a late failure from a closed session cannot publish an error or end loading', async () => {
  const { session, requests, events } = fixture();
  const pending = session.expand('aircraft', 'OLD');
  session.dispose();
  requests[0].respond(Response.json({ error: 'Old aircraft failed' }, { status: 503 }));
  await pending;
  await session.expand('aircraft', 'OLD');
  assert.equal(requests.length, 1);
  assert.deepEqual(events, [{ phase: 'loading' }]);
});

test('concurrent nodes settle independently, duplicates are skipped, and a failure remains retryable', async () => {
  const { session, requests, events } = fixture();
  const first = session.expand('company', 'OWNER');
  const second = session.expand('country', 'US');
  await session.expand('company', 'OWNER');
  assert.equal(requests.length, 2);
  requests[0].respond(Response.json({ error: 'Temporarily unavailable' }, { status: 503 }));
  await first;
  assert.deepEqual(events[2], { phase: 'failed', error: 'Temporarily unavailable', loading: true });

  const country = graph('United States');
  requests[1].respond(Response.json(country));
  await second;
  assert.deepEqual(events[3], { phase: 'ready', key: 'country:US', data: country, loading: false });
  await session.expand('country', 'US');
  assert.equal(requests.length, 2);
  const retry = session.expand('company', 'OWNER');
  requests[2].respond(Response.json(graph('Owner')));
  await retry;
  assert.equal(events.at(-1).phase, 'ready');
});
