import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dest = resolve(root, 'public/vendor/vehicle');
const dist = resolve(root, 'node_modules/onnxruntime-web/dist');
const model = resolve(dest, 'ssd-mobilenet-v1-int8.onnx');
const expectedSize = 9540809;
const sha = '2b79e6a7fb1ec6a33f332b9b10d82d9de4b7b49dcd26b5946921bb356895c954';
const modelSource = 'https://media.githubusercontent.com/media/onnx/models/c5cae0f1942c8d7727372c7b1f6b485aa39e4421/validated/vision/object_detection_segmentation/ssd-mobilenetv1/model/ssd_mobilenet_v1_12-int8.onnx';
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
for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  await copyFile(resolve(dist, file), resolve(dest, file));
}
console.log('Verified vehicle model and matching ONNX Runtime browser assets.');
