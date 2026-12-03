export const WATCH_MS = 30_000;
export const SAMPLE_MS = 2_500;
export const VISION_ASSETS = '/vendor/vehicle/';
export type Box = { x: number; y: number; w: number; h: number };
export type VehicleKind = 'Car' | 'Truck' | 'Bus' | 'Motorcycle';
export type Paint = 'Black' | 'Gray' | 'White' | 'Red' | 'Orange' | 'Yellow' | 'Green' | 'Blue' | 'Purple' | 'Unknown';
export type Detection = { box: Box; kind: VehicleKind; score: number };
export type Vehicle = Detection & { paint: Paint };
export type WatchReading = { frames: number; peak: number };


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
  const w = Math.round(width * .62), h = Math.round(height * .63);
  const tiles = [0, height - h].flatMap(y => [0, width - w].map(x => ({ x, y, w, h })));
  return [full, ...tiles];
}

export function mapTileDetection(detection: Detection, tile: Region, width: number, height: number): Detection | null {
  const { x, y, w, h } = detection.box;
  const edge = 0.025;
  if ((tile.x > 0 && x <= edge) || (tile.y > 0 && y <= edge)
    || (tile.x + tile.w < width && x + w >= 1 - edge)
    || (tile.y + tile.h < height && y + h >= 1 - edge)) return null;
  return {
    ...detection, box: {
      x: (tile.x + x * tile.w) / width, y: (tile.y + y * tile.h) / height,
      w: w * tile.w / width, h: h * tile.h / height
    }
  };
}

export function mergeVehicleDetections(detections: Detection[]) {
  const kept: Detection[] = [];
  for (const candidate of [...detections].sort((a, b) => b.score - a.score)) {
    if (!kept.some(other => looksLikeSameBox(candidate.box, other.box, 0.45))) kept.push(candidate);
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
  // In dim road footage a small absolute blue cast can look highly saturated.
  // Do not turn those shadow or glass pixels into votes for body paint.
  if (hue < 260) return chroma >= Math.max(48, max * .30) ? 'Blue' : null;
  return 'Purple';
}

type ShadowTint = { rg: number; bg: number };

// Use a sparse grid of source pixels, never the letterbox padding. Require a
// bright neutral reference and a consistent cool bias in shadows across the frame.
function findShadowTint(rgba: Uint8ClampedArray, width: number, area: Box): ShadowTint | null {
  const shadows: (ShadowTint & { quadrant: number })[] = [];
  const lights = new Set<number>();
  let bright = 0;
  for (let row = 0; row < 24; row++) for (let col = 0; col < 32; col++) {
    const x = Math.floor(area.x + (col + .5) * area.w / 32);
    const y = Math.floor(area.y + (row + .5) * area.h / 24);
    const i = 4 * (y * width + x), r = rgba[i], g = rgba[i+1], b = rgba[i+2];
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    const quadrant = Number(col >= 16) + 2 * Number(row >= 12);
    if (g >= 135 && g <= 230 && spread <= 16) { lights.add(quadrant); bright++; }
    if (g >= 32 && g <= 110 && spread <= 44 && Math.min(r, b) >= 12) {
      shadows.push({ rg: r - g, bg: b - g, quadrant });
    }
  }
  if (bright < 16 || lights.size < 2 || shadows.length < 24) return null;
  const median = (channel: keyof ShadowTint) => shadows.map(s => s[channel]).sort((a, b) => a - b)[shadows.length >> 1];
  const rg = median('rg'), bg = median('bg');
  if (rg < -18 || rg > -2 || bg < 6 || bg > 24 || bg - rg < 14) return null;
  const agreeing = shadows.filter(s => Math.abs(s.rg - rg) <= 8 && Math.abs(s.bg - bg) <= 8);
  return agreeing.length >= shadows.length * .45 && new Set(agreeing.map(s => s.quadrant)).size >= 3
    ? { rg, bg } : null;
}

export function createFramePaintReader(rgba: Uint8ClampedArray, width: number, height: number,
  area: Box = { x: 0, y: 0, w: width, h: height }) {
  let tint: ShadowTint | null | undefined;
  return (box: Box) => {
    if (tint === undefined) tint = findShadowTint(rgba, width, area);
    return estimatePaint(rgba, width, height, box, tint);
  };
}

export function estimatePaint(rgba: Uint8ClampedArray, width: number, height: number, box: Box, tint: ShadowTint | null = null): Paint {
  if (box.w * width < 16 || box.h * height < 14) return 'Unknown';
  const x0 = Math.floor((box.x + box.w * 0.25) * width), x1 = Math.ceil((box.x + box.w * 0.75) * width);
  const band = (top: number, bottom: number, correctShadows = false): Paint => {
    const y0 = Math.floor((box.y + box.h * top) * height), y1 = Math.ceil((box.y + box.h * bottom) * height);
    const counts = new Map<Paint, number>();
    const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 12));
    let total = 0, usable = 0;
    for (let y = y0; y < y1 && y < height; y += step) for (let x = x0; x < x1 && x < width; x += step) {
      const i = (y * width + x) * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      let paint = pixelPaint(r, g, b);
      if (!paint && correctShadows && tint && r <= g && g <= b && g >= 32 && g <= 110 && b - r <= 44
        && Math.abs(r - g - tint.rg) <= 8 && Math.abs(b - g - tint.bg) <= 8) {
        paint = g <= 68 ? 'Black' : 'Gray';
      }
      total++;
      if (paint) { usable++; counts.set(paint, (counts.get(paint) ?? 0) + 1); }
    }
    const [best, runner] = [...counts].sort((a, b) => b[1] - a[1]);
    if (!best || usable < 12 || usable / total < 0.62 || best[1] / usable < 0.66
      || (best[1] - (runner?.[1] ?? 0)) / usable < 0.24) return 'Unknown';
    return best[0];
  };
  // Two agreeing patches, not a dark window or a single sunlit reflection.
  const votes = [band(.15, .35), band(.40, .58), band(.62, .79)];
  const paint = votes.find(p => p !== 'Unknown' && votes.filter(other => other === p).length >= 2) ?? 'Unknown';
  // A blue windshield cannot replace evidence from the two body patches.
  if (paint === 'Blue' && (votes[0] !== 'Blue' || votes[2] !== 'Blue')) return 'Unknown';
  if (paint === 'Unknown' && tint) {
    const roof = band(.15, .35, true);
    if ((roof === 'Black' || roof === 'Gray') && roof === band(.62, .79, true)) return roof;
  }
  return paint;
}

type PaintObservation = Pick<Vehicle, 'kind' | 'paint'> | { label: string; paint?: Paint };

export function summarizeCarPaint(detections: readonly PaintObservation[]) {
  const paints = new Map<Paint, number>();
  let carCount = 0;
  for (const detection of detections) {
    if ('kind' in detection ? detection.kind !== 'Car' : detection.label !== 'car') continue;
    const paint = detection.paint ?? 'Unknown';
    paints.set(paint, (paints.get(paint) ?? 0) + 1);
    carCount++;
  }
  return { carCount, paints };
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
