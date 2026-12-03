// Offline benchmark: node --experimental-strip-types scripts/check-traffic-frame.mjs image [left,top,width,height]
import { readFile } from 'node:fs/promises';
import * as ort from 'onnxruntime-web/wasm';
import sharp from 'sharp';
import { decodeYolox, letterbox, MODEL_FILE } from '../src/lib/cameras/yolox.ts';
import { createFramePaintReader, detectionRegions, mapTileDetection, mergeVehicleDetections } from '../src/lib/cameras/vehicle-vision.ts';

const [file, crop] = process.argv.slice(2);
if (!file) throw new Error('Provide a local camera image, optionally followed by left,top,width,height.');
let image = sharp(file);
if (crop) {
  const [left, top, width, height] = crop.split(',').map(Number);
  image = image.extract({ left, top, width, height });
}
const { data, info: { width, height } } = await image.resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
  .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
ort.env.wasm.numThreads = 1;
const bytes = await readFile(new URL('../public/vendor/vehicle/' + MODEL_FILE, import.meta.url));
const detector = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
try {
  const start = performance.now(), detections = [];
  for (const region of detectionRegions(width, height, true)) {
    const input = new ort.Tensor('float32', letterbox(data, width, region), [1, 3, 640, 640]);
    try {
      const outputs = await detector.run({ [detector.inputNames[0]]: input });
      try {
        for (const box of decodeYolox(outputs[detector.outputNames[0]].data, region.w, region.h)) {
          const mapped = mapTileDetection(box, region, width, height);
          if (mapped) detections.push(mapped);
        }
      } finally { for (const output of Object.values(outputs)) output.dispose(); }
    } finally { input.dispose(); }
  }
  const readPaint = createFramePaintReader(data, width, height);
  const vehicles = mergeVehicleDetections(detections).map(d => ({
    kind: d.kind, score: Number(d.score.toFixed(2)), paint: readPaint(d.box),
    box: [d.box.x, d.box.y, d.box.w, d.box.h].map(v => Number(v.toFixed(3))),
  }));
  console.log(JSON.stringify({ width, height, milliseconds: Math.round(performance.now() - start), vehicles }, null, 2));
} finally { await detector.release(); }
