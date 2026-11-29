import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/iptv-playlist.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
});
const { createIptvPlaylist } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const timestamp = '2026-11-28T12:00:00Z';
function playlist(country, overrides = {}) {
  const channel = { id: country, countryCode: country, name: `${country} News`, group: 'News',
    streamUrl: 'https://example.com/live.m3u8', streamType: 'hls', source: 'iptv-org', sourceUrl: 'https://example.com/list.m3u' };
  return Response.json({ country, channels: [channel], timestamp, stale: false, ...overrides });
}
const error = () => Response.json({ error: 'Upstream unavailable' }, { status: 502 });

function setup() {
  const requests = [], states = [];
  const picker = createIptvPlaylist('US', state => states.push(state), (url, options) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    requests.push({ url, signal: options.signal, resolve, reject });
    return promise;
  });
  return { picker, requests, states, current: () => states.at(-1) };
}

test('an old country success cannot replace the new list, timestamp, or status', async () => {
  const { picker, requests, current } = setup();
  const us = picker.setActive(true);
  const doLoad = picker.select('DO');
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(current().country, 'DO');
  assert.equal(current().snapshot, null);
  requests[1].resolve(playlist('DO'));
  await doLoad;
  const ready = current();
  assert.equal(ready.phase, 'ready');
  assert.equal(ready.snapshot.channels[0].name, 'DO News');
  requests[0].resolve(playlist('US', { timestamp: '2026-11-28T13:00:00Z' }));
  await us;
  assert.equal(current(), ready);
});

test('an old country failure cannot end the new country loading state', async () => {
  const { picker, requests, current } = setup();
  const us = picker.setActive(true);
  const doLoad = picker.select('DO');
  requests[0].resolve(error());
  await us;
  assert.equal(current().phase, 'loading');
  assert.equal(current().notice, null);
  requests[1].resolve(playlist('DO'));
  await doLoad;
  assert.equal(current().country, 'DO');
});

test('a failed manual refresh keeps the selected country snapshot and timestamp', async () => {
  const { picker, requests, current } = setup();
  const first = picker.setActive(true);
  requests[0].resolve(playlist('US'));
  await first;
  const good = current().snapshot;
  const refresh = picker.refresh();
  assert.equal(requests[1].url, '/api/iptv/channels?country=US&refresh=1');
  assert.equal(current().phase, 'refreshing');
  assert.equal(current().snapshot, good);
  requests[1].reject(new Error('Offline'));
  await refresh;
  assert.equal(current().phase, 'failed');
  assert.equal(current().snapshot, good);
  assert.equal(current().snapshot.timestamp, timestamp);
  assert.match(current().notice, /showing the last available/i);
  assert.equal(requests.length, 2);
});

test('stale fallback keeps the last good list; confirmed empty can replace it', async () => {
  const { picker, requests, current } = setup();
  const initial = picker.setActive(true);
  requests[0].resolve(playlist('US'));
  await initial;
  const good = current().snapshot;
  const stale = picker.refresh();
  requests[1].resolve(playlist('US', { stale: true, channels: [], warning: 'Using cached channels' }));
  await stale;
  assert.equal(current().phase, 'stale');
  assert.equal(current().snapshot, good);
  const empty = picker.refresh();
  requests[2].resolve(playlist('US', { channels: [] }));
  await empty;
  assert.equal(current().phase, 'empty');
  assert.deepEqual(current().snapshot.channels, []);
});

test('a response from a previous attempt cannot publish after leaving and reopening the same country', async () => {
  const { picker, requests, current } = setup();
  const beforeClose = picker.setActive(true);
  picker.setActive(false);
  const reopened = picker.setActive(true);
  await picker.refresh();
  assert.equal(requests.length, 2, 'a pending attempt is not duplicated');
  requests[0].resolve(playlist('US'));
  await beforeClose;
  assert.equal(current().phase, 'loading');
  picker.dispose();
  const last = current();
  assert.equal(requests[1].signal.aborted, true);
  requests[1].resolve(playlist('US'));
  await reopened;
  assert.equal(current(), last);
});

test('wrong-country data is not accepted, even when the response succeeds', async () => {
  const { picker, requests, current } = setup();
  const first = picker.setActive(true);
  requests[0].resolve(playlist('DO'));
  await first;
  assert.equal(current().country, 'US');
  assert.equal(current().phase, 'failed');
  assert.equal(current().snapshot, null);
});
