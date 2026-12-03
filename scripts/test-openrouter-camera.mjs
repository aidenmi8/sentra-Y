import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, next) {
    return next(context.parentURL?.includes('/src/lib/oi/') && specifier.startsWith('./') && !specifier.endsWith('.ts')
      ? specifier + '.ts' : specifier, context);
  },
});

test('OpenRouter sign-in matches state, uses S256, and consumes each local callback once', async () => {
  const auth = await import('../src/lib/oi/openrouter-session.ts');
  const entries = new Map();
  const storage = { setItem: (k, v) => entries.set(k, v), getItem: k => entries.get(k) ?? null, removeItem: k => entries.delete(k) };
  const url = await auth.prepareOpenRouter(storage, new URL('https://sentra.example/?lat=18&layers=cctv'), crypto, 1_000);
  assert.equal(url.origin, 'https://openrouter.ai');
  assert.equal(url.searchParams.get('callback_url'), 'https://sentra.example/oi/openrouter/callback');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const state = url.searchParams.get('state');
  assert.equal(auth.takeOpenRouterCallback(storage, new URLSearchParams({ state: 'wrong', code: 'test-code' }), 1_001), null);
  const callback = new URLSearchParams({ state, code: 'test-code' });
  const result = auth.takeOpenRouterCallback(storage, callback, 1_002);
  assert.equal(result.returnTo, '/?lat=18&layers=cctv');
  assert.equal(Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(result.verifier))).toString('base64url'),
    url.searchParams.get('code_challenge'));
  assert.equal(auth.takeOpenRouterCallback(storage, callback, 1_003), null);
  const camera = await auth.prepareOpenRouter(storage, new URL('http://localhost:3005/?zoom=14&layers=cctv'), crypto, 2_000, 'camera');
  const cameraReturn = auth.takeOpenRouterCallback(storage,
    new URLSearchParams({ state: camera.searchParams.get('state'), code: 'test-code' }), 2_001);
  assert.equal(cameraReturn.consumer, 'camera');
  assert.equal(cameraReturn.returnTo, '/?zoom=14&layers=cctv');
  auth.saveOpenRouterSession(storage, 'sk-or-fixture-abcdefghij', 2_002);
  assert.equal(auth.readOpenRouterSession(storage, 2_003), 'sk-or-fixture-abcdefghij');
  await assert.rejects(auth.prepareOpenRouter(storage, new URL('http://sentra.example/'), crypto, 1_000));
});

test('OpenRouter account catalog uses fixed routes, excludes non-text models, and returns no account data', async () => {
  const { listOpenRouterModels, exchangeOpenRouterCode } = await import('../src/lib/oi/openrouter.ts');
  const key = 'sk-or-fixture-abcdefghij';
  const verifier = 'a'.repeat(43);
  const signal = new AbortController().signal;
  const issued = await exchangeOpenRouterCode('test-code', verifier, signal, async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/auth/keys');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), { code: 'test-code', code_verifier: verifier, code_challenge_method: 'S256' });
    return Response.json({ key, user_id: 'private' });
  });
  assert.equal(issued, key);
  const models = await listOpenRouterModels(key, signal, async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/v1/models/user');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    return Response.json({ data: [
      { id: 'workspace/custom', name: 'Custom Model', architecture: { input_modalities: ['text'], output_modalities: ['text'] }, user_id: 'private' },
      { id: 'workspace/image', architecture: { output_modalities: ['image'] } },
      { id: 'https://arbitrary.invalid/:secret', name: 'Invalid' },
    ] });
  });
  assert.deepEqual(models, [{ id: 'workspace/custom', name: 'Custom Model' }]);
  await assert.rejects(exchangeOpenRouterCode('test-code', 'invalid', signal, () => assert.fail('No provider call expected')), { status: 400 });
});

test('the camera catalog only includes account models with text and image input, text output and structured results', async () => {
  const { listOpenRouterModels } = await import('../src/lib/oi/openrouter.ts');
  const vision = { input_modalities: ['text', 'image'], output_modalities: ['text'] };
  const supported_parameters = ['structured_outputs'];
  const models = await listOpenRouterModels('sk-or-fixture-abcdefghij', new AbortController().signal,
    async (url) => {
      const endpoint = new URL(url);
      assert.equal(endpoint.pathname, '/api/v1/models/user');
      assert.equal(endpoint.searchParams.get('input_modalities'), 'image');
      return Response.json({ data: [
        { id: 'workspace/vision', name: 'Vision model', architecture: vision, supported_parameters },
        { id: 'workspace/text', architecture: { ...vision, input_modalities: ['text'] }, supported_parameters },
        { id: 'workspace/generator', architecture: { ...vision, output_modalities: ['image'] }, supported_parameters },
        { id: 'workspace/loose', architecture: vision },
        { id: 'workspace/unknown' },
      ] });
    }, 'vision');
  assert.deepEqual(models, [{ id: 'workspace/vision', name: 'Vision model' }]);
});
