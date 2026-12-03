import assert from 'node:assert/strict';
import test from 'node:test';

const vision = () => import('../src/lib/cameras/vehicle-vision.ts');

test('counts vehicle boxes only and filters weak, invalid, or duplicate detections', async () => {
  const { vehicleBoxes } = await vision();
  const result = vehicleBoxes(
    [3, 1, 8, 3, 4], [0.95, 0.99, 0.5, 0.8, 0.9],
    [0.15, 0.15, 0.45, 0.45, 0.1, 0.1, 0.5, 0.5, 0.1, 0.1, 0.5, 0.5, 0.16, 0.16, 0.44, 0.44, 0.8, 0.8, 0.7, 0.7],
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].kind, 'Car');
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
