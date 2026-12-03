import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';

const crop = () => import('../src/lib/cameras/vehicle-crop.ts');
const provider = () => import('../src/lib/cameras/vehicle-make-model.ts');
const car = { kind: 'Car', score: 0.94, box: { x: 0.2, y: 0.2, w: 0.4, h: 0.3 } };

test('only a sufficiently large, in-frame car gets a crop', async () => {
  const { vehicleCropBounds } = await crop();
  assert.deepEqual(vehicleCropBounds(car, 640, 400), { x: 128, y: 80, width: 256, height: 120 });
  assert.equal(vehicleCropBounds(car, 160, 90), null);
  assert.equal(vehicleCropBounds({ ...car, score: 0.6 }, 640, 400), null);
  assert.equal(vehicleCropBounds({ ...car, kind: 'Truck' }, 640, 400), null);
  assert.equal(vehicleCropBounds({ ...car, box: { ...car.box, x: 0 } }, 640, 400), null);
  assert.equal(vehicleCropBounds({ ...car, box: { ...car.box, w: NaN } }, 640, 400), null);
});

test('poor exposure or insufficient detail prevents a model request', async () => {
  const { usableCropPixels } = await crop();
  const pixels = (value) => {
    const out = new Uint8ClampedArray(96 * 64 * 4);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) {
      const v = value(x, y);
      out.set([v, v, v, 255], (y * 96 + x) * 4);
    }
    return out;
  };
  assert.equal(usableCropPixels(pixels(() => 18), 96, 64), false);
  assert.equal(usableCropPixels(pixels(() => 246), 96, 64), false);
  assert.equal(usableCropPixels(pixels(x => 70 + x), 96, 64), false);
  assert.equal(usableCropPixels(pixels(x => x % 8 < 4 ? 90 : 180), 96, 64), true);
});

const reply = (prediction, finishReason = 'STOP') => ({
  candidates: [{ finishReason, content: { parts: [{ thought: true, text: 'not visible' }, { text: JSON.stringify(prediction) }] } }],
});
const identified = { make: 'Toyota', model: 'Corolla', confidence: 'high', evidence: 'distinctive_features' };

test('only high-confidence make and model with visual evidence are accepted', async () => {
  const { parseMakeModel } = await provider();
  assert.deepEqual(parseMakeModel(reply(identified)), { make: 'Toyota', model: 'Corolla' });
  for (const bad of [
    reply({ ...identified, confidence: 'low' }),
    reply({ ...identified, evidence: 'insufficient' }),
    reply({ ...identified, model: 'Unknown' }),
    reply({ ...identified, model: 'Corolla / Camry' }),
    reply({ ...identified, make: '<script>' }),
    reply(identified, 'MAX_TOKENS'),
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{invalid' }] } }] },
    {},
  ]) assert.equal(parseMakeModel(bad), null);
});

test('model request is bounded to the crop and uses the caller key only', async () => {
  const { askMakeModel, MakeModelError } = await provider();
  const bytes = Buffer.from([1, 2, 3]);
  const key = 'example-not-a-real-api-key';
  const signal = new AbortController().signal;
  const result = await askMakeModel(bytes, key, signal, async (url, init) => {
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    assert.ok(url.endsWith('/gemini-3.8-flash:generateContent'));
    assert.equal(init.headers['x-goog-api-key'], key);
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    const body = JSON.parse(init.body);
    assert.deepEqual(body.contents[0].parts[1].inlineData, { mimeType: 'image/jpeg', data: bytes.toString('base64') });
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.ok(!init.body.includes(key));
    return Response.json(reply(identified));
  });
  assert.deepEqual(result, { make: 'Toyota', model: 'Corolla' });
  await assert.rejects(askMakeModel(bytes, key, signal,
    async () => Response.json({ error: key }, { status: 429 })), error =>
    error instanceof MakeModelError && error.status === 429 && !error.message.includes(key));
});

test('crop input rejects non-JPEG, oversized bodies and out-of-bounds images', async () => {
  const { readVehicleCrop, MAX_CROP_BYTES } = await provider();
  const request = (body, contentType = 'image/jpeg') => new Request('http://localhost', {
    method: 'POST', headers: { 'content-type': contentType }, body,
  });
  const jpeg = (width, height) => sharp({ create: { width, height, channels: 3, background: '#aaa' } }).jpeg().toBuffer();
  const good = await jpeg(105, 72);
  assert.equal((await sharp(await readVehicleCrop(request(good))).metadata()).width, 105);
  await assert.rejects(readVehicleCrop(request(good, 'text/plain')), { status: 415 });
  await assert.rejects(readVehicleCrop(request(Buffer.alloc(MAX_CROP_BYTES + 1))), { status: 413 });
  await assert.rejects(readVehicleCrop(request(Buffer.from([255, 216, 255]))), { status: 422 });
  await assert.rejects(readVehicleCrop(request(await jpeg(48, 32))), { status: 422 });
  await assert.rejects(readVehicleCrop(request(await jpeg(800, 800))), { status: 422 });
});

test('OpenRouter sends just the selected JPEG to the chosen vision model and abstains on weak results', async () => {
  const { askOpenRouterMakeModel } = await provider();
  const jpeg = Buffer.from([255, 216, 255, 0]);
  const key = 'sk-or-fixture-abcdefghij';
  const signal = new AbortController().signal;
  const model = 'workspace/vision';
  const response = (item, finish_reason = 'stop') => Response.json({ choices: [
    { message: { content: JSON.stringify(item) }, finish_reason },
  ] });
  const result = await askOpenRouterMakeModel(jpeg, key, model, signal, async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    assert.equal(options.redirect, 'error');
    const job = JSON.parse(options.body);
    assert.equal(job.model, model);
    assert.equal(job.response_format.type, 'json_schema');
    assert.equal(job.provider.require_parameters, true);
    assert.deepEqual(job.messages[0].content[1], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + jpeg.toString('base64') } });
    assert.ok(!options.body.includes(key));
    return response(identified);
  });
  assert.deepEqual(result, { make: 'Toyota', model: 'Corolla' });
  assert.equal(await askOpenRouterMakeModel(jpeg, key, model, signal,
    async () => response({ ...identified, confidence: 'low' })), null);
  assert.equal(await askOpenRouterMakeModel(jpeg, key, model, signal,
    async () => response(identified, 'length')), null);
  await assert.rejects(askOpenRouterMakeModel(jpeg, key, model, signal,
    async () => Response.json({ error: key }, { status: 402 })), error =>
    error.status === 402 && !error.message.includes(key));
});
