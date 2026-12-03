import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dest = resolve(root, 'public/vendor/vehicle');
const dist = resolve(root, 'node_modules/onnxruntime-web/dist');
const model = resolve(dest, 'yolox-s-2022nov.onnx');
const expectedSize = 35858002;
const sha = 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063';
const modelSource = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/object_detection_yolox/object_detection_yolox_2022nov.onnx';
const verified = bytes => bytes.length === expectedSize && createHash('sha256').update(bytes).digest('hex') === sha;

await mkdir(dest, { recursive: true });
if (!verified(await readFile(model).catch(() => Buffer.alloc(0)))) {
  const res = await fetch(modelSource, { signal: AbortSignal.timeout(60_000), redirect: 'error' });
  if (!res.ok || !res.body) throw new Error(`Vehicle model download failed: HTTP ${res.status}`);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > expectedSize) { await reader.cancel(); throw new Error('Vehicle model exceeds the expected size.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = Buffer.concat(chunks);
  if (!verified(bytes)) throw new Error('Vehicle model checksum mismatch.');
  await writeFile(model, bytes);
}
for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) {
  await copyFile(resolve(dist, file), resolve(dest, file));
}
console.log('Verified vehicle model and matching ONNX Runtime browser assets.');
