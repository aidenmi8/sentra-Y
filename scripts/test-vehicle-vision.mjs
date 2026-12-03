import assert from 'node:assert/strict';
import test from 'node:test';

test('six-column exports unletterbox centered wide/tall frames and reject raw YOLO heads', async () => {
  const { decodeSix, paddedSize } = await import('../src/lib/cameras/yolo-video.ts');
  for (const [w, h] of [[1280, 720], [360, 640]]) {
    const pad = paddedSize(w, h, true);
    const rows = new Float32Array([pad.x, pad.y, pad.x + pad.w, pad.y + pad.h, .8, 2, 0, 0, 40, 40, .4, 3, 0, 0, 0, 0, 0, 0]);
    const boxes = decodeSix(rows, [1, 3, 6], pad);
    assert.deepEqual(boxes.map(({ score, ...box }) => (assert.ok(score > .79), box)), [{ x: 0, y: 0, w: 1, h: 1, label: 'car' }]);
    assert.throws(() => decodeSix(rows, [1, 84, 8400], pad), /embedded NMS/);
  }
});

test('YOLOX maps the winning COCO class, unpads boxes and rejects padding and non-vehicles', async () => {
  const { decodeYolox, letterbox } = await import('../src/lib/cameras/yolox.ts');
  const output = new Float32Array(8400 * 85);
  const set = (x, y, cls) => {
    const offset = (80 * y + x) * 85;
    output.set([0, 0, Math.log(4), Math.log(2), 0.8], offset);
    output[offset + 5 + cls] = 0.75;
  };
  set(20, 20, 2); set(30, 60, 7); set(40, 20, 0);
  const [car, ...rest] = decodeYolox(output, 640, 320);
  assert.deepEqual(rest, []);
  assert.equal(car.kind, 'Car');
  assert.ok(Math.abs(car.score - .6) < 1e-5);
  assert.ok(Math.abs(car.box.y - 152 / 320) < 1e-5);
  const rgb = letterbox(new Uint8ClampedArray([23, 45, 67, 255, 200, 10, 20, 255]), 2, { x: 0, y: 0, w: 2, h: 1 });
  assert.deepEqual([rgb[0], rgb[640 * 640], rgb[2 * 640 * 640], rgb[639 * 640]], [23, 45, 67, 114]);
});

test('crossings require an observed passage, not repeated boxes, jitter, a gap, or an ambiguous match', async () => {
  const { PassageCounter } = await import('../src/lib/cameras/passage-counter.ts');
  const box = (x, y) => ({ x, y: y - .05, w: .08, h: .1 });
  const run = new PassageCounter();
  let totals;
  for (const [i, y] of [.40, .46, .497, .501, .54, .57, .55].entries())
    totals = run.observe([box(.2, y), box(.7, 1 - y)], i * 300);
  assert.deepEqual(totals, { up: 1, down: 1 });
  const gap = new PassageCounter();
  gap.observe([box(.2, .46)], 0);
  assert.deepEqual(gap.observe([box(.2, .54)], 5000), { up: 0, down: 0 });
  const crowd = new PassageCounter();
  crowd.observe([box(.20, .47), box(.21, .47)], 0);
  assert.deepEqual(crowd.observe([box(.205, .53)], 300), { up: 0, down: 0 });
});

test('paint can use matching roof and hood pixels when the windshield is dark', async () => {
  const { estimatePaint } = await vision();
  const w = 40, h = 24, buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)for (let x = 0; x < w; x++)
    buf.set(y < h * .36 || y > h * .6 ? [178, 43, 39, 255] : [54, 62, 65, 255], 4 * (y * w + x));
  assert.equal(estimatePaint(buf, w, h, { x: 0, y: 0, w: 1, h: 1 }), 'Red');
});

const vision = () => import('../src/lib/cameras/vehicle-vision.ts');

function paintBands(roof, middle, lower) {
  const side = 48;
  const rgba = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const edge = Math.min(x, y, side - 1 - x, side - 1 - y) < 2;
    const rgb = edge ? [34, 211, 238] : y < .38 * side ? roof : y < .60 * side ? middle : lower;
    rgba.set([...rgb, 255], (y * side + x) * 4);
  }
  return [rgba, side, side, { x: 0, y: 0, w: 1, h: 1 }];
}

test('cool shadow samples from FL511-566 are not sufficient evidence of blue paint', async () => {
  const { estimatePaint } = await vision();
  assert.equal(estimatePaint(...paintBands([44, 58, 74], [75, 91, 107], [55, 71, 87])), 'Unknown');
  assert.equal(estimatePaint(...paintBands([41, 53, 76], [42, 54, 76], [41, 50, 69])), 'Unknown');
});

test('blue needs body evidence, not a windshield reflection or cyan box border', async () => {
  const { estimatePaint } = await vision();
  const blue = [48, 78, 161], white = [223, 226, 230], navy = [19, 40, 83];
  assert.equal(estimatePaint(...paintBands(blue, blue, white)), 'Unknown');
  assert.equal(estimatePaint(...paintBands(white, blue, white)), 'White');
  assert.equal(estimatePaint(...paintBands(blue, white, blue)), 'Blue');
  assert.equal(estimatePaint(...paintBands(navy, navy, navy)), 'Blue');
});

test('frame calibration needs neutral references; it can recover neutral paint without erasing saturated blue', async () => {
  const { createFramePaintReader } = await vision();
  const side = 160, rgba = new Uint8ClampedArray(side * side * 4);
  const boxes = [{ x: .10, y: .40, w: .25, h: .25 }, { x: .60, y: .40, w: .25, h: .25 }];
  const read = (references) => {
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const k = boxes.findIndex(b => x >= side * b.x && x < side * (b.x + b.w) && y >= side * b.y && y < side * (b.y + b.h));
      const rgb = k === 0 ? [44, 58, 74] : k === 1 ? [19, 40, 83]
        : references && (x + y) % 17 < 8 ? [170, 171, 168] : [61, 73, 90];
      rgba.set([...rgb, 255], 4 * (y * side + x));
    }
    return boxes.map(createFramePaintReader(rgba, side, side));
  };
  assert.deepEqual(read(false), ['Unknown', 'Blue']);
  assert.deepEqual(read(true), ['Black', 'Blue']);
});

test('letterbox padding is not a lighting reference', async () => {
  const { createFramePaintReader } = await vision();
  const side = 160, rgba = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const padding = y < 40 || y >= 120;
    rgba.set(padding ? [180, 180, 180, 255] : [44, 58, 74, 255], (y * side + x) * 4);
  }
  const box = { x: .25, y: .40, w: .25, h: .25 };
  assert.equal(createFramePaintReader(rgba, side, side)(box), 'Black');
  assert.equal(createFramePaintReader(rgba, side, side, { x: 0, y: 40, w: 160, h: 80 })(box), 'Unknown');
});

test('snapshot and live legends count paint for cars only, including unknowns', async () => {
  const { summarizeCarPaint } = await vision();
  for (const detections of [
    [{ kind: 'Car', paint: 'White' }, { kind: 'Car', paint: 'Unknown' }, { kind: 'Truck', paint: 'Blue' }],
    [{ label: 'car', paint: 'White' }, { label: 'car' }, { label: 'truck', paint: 'Blue' }],
  ]) {
    const { carCount, paints } = summarizeCarPaint(detections);
    assert.equal(carCount, 2);
    assert.deepEqual([...paints], [['White', 1], ['Unknown', 1]]);
  }
});

test('paint estimate abstains on dark, tiny, and conflicting crops', async () => {
  const { estimatePaint } = await vision();
  const size = 64;
  const image = new Uint8ClampedArray(size * size * 4);
  const box = { x: 0, y: 0, w: 1, h: 1 };
  const fill = (rgb) => { for (let i = 0; i < image.length; i += 4) image.set([...rgb, 255], i); };
  fill([167, 48, 45]);
  assert.equal(estimatePaint(image, size, size, box), 'Red');
  fill([108, 55, 83]);
  assert.equal(estimatePaint(image, size, size, box), 'Red');
  fill([142, 59, 176]);
  assert.equal(estimatePaint(image, size, size, box), 'Purple');
  fill([50, 79, 160]);
  assert.equal(estimatePaint(image, size, size, box), 'Blue');
  fill([229, 230, 222]);
  assert.equal(estimatePaint(image, size, size, box), 'White');
  for (let i = 0; i < image.length; i += 4) {
    image.set(((i / 4) % size) < size / 2 ? [167, 48, 45, 255] : [50, 79, 160, 255], i);
  }
  assert.equal(estimatePaint(image, size, size, box), 'Unknown');
  fill([10, 8, 6]);
  assert.equal(estimatePaint(image, size, size, box), 'Unknown');
  assert.equal(estimatePaint(image, size, size, { ...box, w: 0.05 }), 'Unknown');
});

test('a frozen snapshot contributes one analyzed frame, not repeated traffic', async () => {
  const { frameSignature, addReading } = await vision();
  const frame = new Uint8ClampedArray(32 * 32 * 4);
  const seen = new Set();
  const mark = frameSignature(frame, 32, 32);
  const first = addReading(seen, mark, 3, { frames: 0, peak: 0 });
  assert.deepEqual(first, { frames: 1, peak: 3 });
  assert.deepEqual(addReading(seen, mark, 6, first), first);
  frame.fill(120);
  assert.deepEqual(addReading(seen, frameSignature(frame, 32, 32), 4, first), { frames: 2, peak: 4 });
});

test('snapshot routes are fixed to supported traffic providers and reject arbitrary addresses', async () => {
  const { analysisSnapshot } = await import('../src/lib/cameras/analysis-snapshot.ts');
  assert.equal(analysisSnapshot('fl511-602').url, 'https://fl511.com/map/Cctv/602');
  assert.equal(analysisSnapshot('madrid-06303').url, 'https://informo.madrid.es/cameras/Camara06303.jpg');
  assert.equal(analysisSnapshot('fl511-602/../../'), null);
  assert.equal(analysisSnapshot('https://example.com/anything'), null);
  assert.equal(analysisSnapshot('ny511-123'), null);
});

test('detail mode covers the frame with bounded overlapping tiles', async () => {
  const { detectionRegions } = await vision();
  const regions = detectionRegions(640, 360, true);
  assert.deepEqual(detectionRegions(640, 360, false), [{ x: 0, y: 0, w: 640, h: 360 }]);
  assert.ok(regions.length > 1 && regions.length <= 10);
  for (const [x, y] of [[0, 0], [639, 359], [319, 179], [639, 0], [0, 359]]) {
    assert.ok(regions.slice(1).some(r => r.x <= x && r.y <= y && x < r.x + r.w && y < r.y + r.h));
  }
  assert.equal(detectionRegions(100, 60, true).length, 1);
});

test('tile boxes map to the original image, reject clipped fragments, and merge duplicate detections', async () => {
  const { mapTileDetection, mergeVehicleDetections } = await vision();
  const tile = { x: 150, y: 0, w: 250, h: 220 };
  const item = { kind: 'Car', score: 0.8, box: { x: 0.1, y: 0.2, w: 0.2, h: 0.2 } };
  const mapped = mapTileDetection(item, tile, 500, 300);
  assert.equal(mapped.box.x, 0.35);
  assert.equal(mapped.box.w, 0.1);
  assert.equal(mapTileDetection({ ...item, box: { ...item.box, x: 0 } }, tile, 500, 300), null);
  const same = { ...mapped, score: 0.65, box: { ...mapped.box, x: 0.36 } };
  const nearby = { ...mapped, score: 0.75, box: { ...mapped.box, x: 0.46 } };
  assert.deepEqual(mergeVehicleDetections([same, mapped, nearby]), [mapped, nearby]);
});
