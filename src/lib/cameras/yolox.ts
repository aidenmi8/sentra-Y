import type { Box, Detection, VehicleKind } from './vehicle-vision';

export const MODEL_FILE = 'yolox-s-2022nov.onnx';
const SIDE = 640, PLANE = SIDE * SIDE;
const COCO: Partial<Record<number, VehicleKind>> = { 2: 'Car', 3: 'Motorcycle', 5: 'Bus', 7: 'Truck' };

// OpenCV Zoo export: RGB, 0..255, NCHW, top-left letterbox padded with 114.
export function letterbox(rgba: Uint8ClampedArray, width: number, tile: Box) {
  const input = new Float32Array(PLANE * 3).fill(114);
  const scale = SIDE / Math.max(tile.w, tile.h);
  const w = Math.round(tile.w * scale), h = Math.round(tile.h * scale);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(tile.h - 1, Math.max(0, (y + .5) / scale - .5)), y0 = Math.floor(sy), dy = sy - y0;
    const row = (tile.y + y0) * width + tile.x, next = y0 + 1 < tile.h ? row + width : row;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(tile.w - 1, Math.max(0, (x + .5) / scale - .5)), x0 = Math.floor(sx), dx = sx - x0;
      const x1 = Math.min(tile.w - 1, x0 + 1);
      for (let c = 0; c < 3; c++)
        input[c * PLANE + y * SIDE + x] = (1 - dy) * ((1 - dx) * rgba[4 * (row + x0) + c] + dx * rgba[4 * (row + x1) + c])
          + dy * ((1 - dx) * rgba[4 * (next + x0) + c] + dx * rgba[4 * (next + x1) + c]);
    }
  }
  return input;
}

export function decodeYolox(data: Float32Array, width: number, height: number): Detection[] {
  if (data.length !== 8400 * 85) throw new Error('Unexpected YOLOX output shape');
  const boxes: Detection[] = [], scale = SIDE / Math.max(width, height);
  let i = 0;
  for (const stride of [8, 16, 32]) for (let y = 0; y < SIDE / stride; y++) for (let x = 0; x < SIDE / stride; x++, i += 85) {
    if (data[i + 4] < .30) continue;
    let cls = 0;
    for (let k = 1; k < 80; k++) if (data[i + 5 + k] > data[i + 5 + cls]) cls = k;
    const kind = COCO[cls], score = data[i + 4] * data[i + 5 + cls];
    if (!kind || !(score >= .30 && score <= 1)) continue;
    const cx = (x + data[i]) * stride, cy = (y + data[i + 1]) * stride;
    const hw = Math.exp(data[i + 2]) * stride / 2, hh = Math.exp(data[i + 3]) * stride / 2;
    const left = Math.max(0, (cx - hw) / (scale * width)), top = Math.max(0, (cy - hh) / (scale * height));
    const w = Math.min(1, (cx + hw) / (scale * width)) - left, h = Math.min(1, (cy + hh) / (scale * height)) - top;
    if ([cx, cy, hw, hh].every(Number.isFinite) && w > 0 && h > 0) boxes.push({ kind, score, box: { x: left, y: top, w, h } });
  }
  return boxes;
}
