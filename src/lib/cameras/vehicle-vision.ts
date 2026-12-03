export const WATCH_MS = 30_000;
export const SAMPLE_MS = 2_500;
export const VISION_ASSETS = '/vendor/vehicle/';
export type Box = { x: number; y: number; w: number; h: number };
export type VehicleKind = 'Car' | 'Truck' | 'Bus' | 'Motorcycle';
export type Paint = 'Black' | 'Gray' | 'White' | 'Red' | 'Orange' | 'Yellow' | 'Green' | 'Blue' | 'Purple' | 'Unknown';
export type Detection = { box: Box; kind: VehicleKind; score: number };
export type Vehicle = Detection & { paint: Paint };
export type WatchReading = { frames: number; peak: number };

const vehicleClasses: Partial<Record<number, VehicleKind>> = { 3: 'Car', 4: 'Motorcycle', 6: 'Bus', 8: 'Truck' };
const clamp = (v: number) => Math.min(1, Math.max(0, v));

function looksLikeSameBox(a: Box, b: Box, threshold = 0.65) {
  const width = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const overlap = width * height;
  return overlap / (a.w * a.h + b.w * b.h - overlap) >= threshold;
}

type Region = Box;
export function detectionRegions(width: number, height: number, detail: boolean): Region[] {
  const full = { x: 0, y: 0, w: width, h: height };
  if (!detail || width < 280 || height < 180) return [full];
  const side = Math.min(width, height) * 0.7;
  const w = Math.round(Math.max(width * 0.39, side)), h = Math.round(Math.max(height * 0.57, side));
  const columns = (size: number) => [0, Math.round((width - size) / 2), width - size];
  const tiles = [0, height - h].flatMap(y => columns(w).map(x => ({ x, y, w, h })));
  if (width >= height * 1.25) {
    // A tighter foreground pass gives vehicles near the camera more pixels in the detector input.
    const nearW = Math.round(width * 0.42), nearH = Math.round(height * 0.42);
    tiles.push(...columns(nearW).map(x => ({ x, y: height - nearH, w: nearW, h: nearH })));
  }
  return [full, ...tiles];
}

export function mapTileDetection(detection: Detection, tile: Region, width: number, height: number): Detection | null {
  const { x, y, w, h } = detection.box;
  const edge = 0.025;
  if ((tile.x > 0 && x <= edge) || (tile.y > 0 && y <= edge)
    || (tile.x + tile.w < width && x + w >= 1 - edge)
    || (tile.y + tile.h < height && y + h >= 1 - edge)) return null;
  return { ...detection, box: { x: (tile.x + x * tile.w) / width, y: (tile.y + y * tile.h) / height,
    w: w * tile.w / width, h: h * tile.h / height } };
}

export function mergeVehicleDetections(detections: Detection[]) {
  const kept: Detection[] = [];
  for (const candidate of [...detections].sort((a, b) => b.score - a.score)) {
    if (!kept.some(other => looksLikeSameBox(candidate.box, other.box, 0.45))) kept.push(candidate);
  }
  return kept;
}

export function vehicleBoxes(classes: ArrayLike<number | bigint>, scores: ArrayLike<number | bigint>, boxes: ArrayLike<number | bigint>, count = classes.length) {
  const candidates: Detection[] = [];
  for (let i = 0; i < Math.min(100, classes.length, scores.length, boxes.length / 4, count); i++) {
    const kind = vehicleClasses[Number(classes[i])];
    const score = Number(scores[i]);
    if (!kind || !Number.isFinite(score) || score < 0.55 || score > 1) continue;
    const [top, left, bottom, right] = Array.from({ length: 4 }, (_, j) => Number(boxes[i * 4 + j]));
    if (![top, left, bottom, right].every(Number.isFinite)) continue;
    const x = clamp(left), y = clamp(top), w = clamp(right) - x, h = clamp(bottom) - y;
    if (w > 0 && h > 0) candidates.push({ kind, score, box: { x, y, w, h } });
  }
  const kept: Detection[] = [];
  for (const item of candidates.sort((a, b) => b.score - a.score)) {
    if (!kept.some(other => looksLikeSameBox(item.box, other.box))) kept.push(item);
  }
  return kept;
}

function pixelPaint(r: number, g: number, b: number): Paint | null {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
  if (max < 38 || max > 246) return null;
  if (chroma < 15 || chroma / max < 0.16) {
    return max >= 192 ? 'White' : max <= 68 ? 'Black' : 'Gray';
  }
  if (max < 65 || chroma < 24 || chroma / max < 0.24) return null;
  const hue = ((max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4) * 60 + 360) % 360;
  if (hue < 17 || hue >= 345 || (hue >= 320 && r - b >= max * 0.115)) return 'Red';
  if (hue >= 305 && r > b && r - b < max * 0.115) return null;
  if (hue < 42) return 'Orange';
  if (hue < 68) return 'Yellow';
  if (hue < 165) return 'Green';
  if (hue < 260) return 'Blue';
  return 'Purple';
}

export function estimatePaint(rgba: Uint8ClampedArray, width: number, height: number, box: Box): Paint {
  if (box.w * width < 22 || box.h * height < 18) return 'Unknown';
  // Center of the body, away from glass, most road pixels, and edge highlights.
  const x0 = Math.floor((box.x + box.w * 0.25) * width), x1 = Math.ceil((box.x + box.w * 0.75) * width);
  const y0 = Math.floor((box.y + box.h * 0.33) * height), y1 = Math.ceil((box.y + box.h * 0.68) * height);
  const counts = new Map<Paint, number>();
  const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 12));
  let total = 0, usable = 0;
  for (let y = y0; y < y1 && y < height; y += step) for (let x = x0; x < x1 && x < width; x += step) {
    const i = (y * width + x) * 4;
    const paint = pixelPaint(rgba[i], rgba[i + 1], rgba[i + 2]);
    total++;
    if (paint) { usable++; counts.set(paint, (counts.get(paint) ?? 0) + 1); }
  }
  const [best, runner] = [...counts].sort((a, b) => b[1] - a[1]);
  if (!best || usable < 20 || usable / total < 0.62 || best[1] / usable < 0.66
    || (best[1] - (runner?.[1] ?? 0)) / usable < 0.24) return 'Unknown';
  return best[0];
}

export function frameSignature(rgba: Uint8ClampedArray, width: number, height: number) {
  let hash = 2166136261;
  for (let y = 0; y < 24; y++) for (let x = 0; x < 32; x++) {
    const i = (Math.floor((y + 0.5) * height / 24) * width + Math.floor((x + 0.5) * width / 32)) * 4;
    for (let channel = 0; channel < 3; channel++) hash = Math.imul(hash ^ (rgba[i + channel] >> 3), 16777619);
  }
  return `${width}:${height}:${hash >>> 0}`;
}

export function addReading(seen: Set<string>, signature: string, count: number, summary: WatchReading): WatchReading {
  if (seen.has(signature)) return summary;
  seen.add(signature);
  return { frames: summary.frames + 1, peak: Math.max(summary.peak, count) };
}
