export const CCTV_PREVIEW_MIN_ZOOM = 13;

export interface PreviewCamera {
  id: string;
  lat: number;
  lng: number;
  name: string;
  feed_url?: string;
  refresh_ms?: number;
}

export type PreviewCandidate<T = PreviewCamera> = { camera: T; x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };
export type PlacedCamera<T = PreviewCamera> = { camera: T; url: string; rect: Rect };
type View = { zoom: number; width: number; height: number; mobile: boolean; viewerOpen?: boolean };

export function snapshotSource(camera: PreviewCamera): string | null {
  try {
    const url = new URL(camera.feed_url ?? '');
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const fl511 = url.hostname === 'fl511.com' && /^\/map\/cctv\/\d+$/i.test(url.pathname);
    return fl511 || /\.(jpeg|jpg|webp|png)$/i.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

export function snapshotInterval(refreshMs?: number) {
  return typeof refreshMs === 'number' && Number.isFinite(refreshMs) && refreshMs > 0 ? Math.max(30_000, refreshMs) : 60_000;
}

export function snapshotRevision(src: string, refreshMs?: number, now = Date.now()) {
  const url = new URL(src);
  if ([...url.searchParams.keys()].some(key => /^(sig|signature|token|x-amz-signature)$/i.test(key))) return url.href;
  const interval = snapshotInterval(refreshMs);
  url.searchParams.set('_t', String(Math.floor(now / interval) * interval));
  return url.href;
}

function overlaps(a: Rect, b: Rect, gap: number) {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap
    && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}

export function placeCameras<T extends PreviewCamera>(candidates: PreviewCandidate<T>[], view: View): PlacedCamera<T>[] {
  const { width, height, mobile } = view;
  if (view.zoom < CCTV_PREVIEW_MIN_ZOOM || !width || !height) return [];
  const w = mobile ? 116 : 160;
  const h = mobile ? 90 : 114;
  const top = mobile ? 72 : 84;
  const bottom = height - (mobile ? 132 : 56);
  const right = width - (mobile ? 10 : 52);
  const viewer = view.viewerOpen
    ? { x: mobile ? 0 : Math.max(0, width - 505), y: height - (mobile ? 355 : 385), w: mobile ? width : 505, h: 385 }
    : null;
  const centerDistance = (a: PreviewCandidate<T>) => (a.x - width / 2) ** 2 + (a.y - height / 2) ** 2;
  const sorted = candidates.filter(({ x, y }) => x >= 0 && y >= 0 && x < width && y < height)
    .sort((a, b) => centerDistance(a) - centerDistance(b) || a.camera.id.localeCompare(b.camera.id));
  const placed: PlacedCamera<T>[] = [];
  const seen = new Set<string>();
  if (right - 10 < w || bottom - top < h) return placed;
  for (const { camera, x, y } of sorted) {
    if (!camera.id || seen.has(camera.id)) continue;
    const url = snapshotSource(camera);
    if (!url) continue;
    const left = Math.round(Math.max(10, Math.min(right - w, x - w / 2)));
    const row = [y - h - 10, y + 10].map(Math.round).find(row => {
      const rect = { x: left, y: row, w, h };
      return row >= top && row + h <= bottom && (!viewer || !overlaps(rect, viewer, 8))
        && placed.every(tile => !overlaps(rect, tile.rect, 10));
    });
    if (row === undefined) continue;
    placed.push({ camera, url, rect: { x: left, y: row, w, h } });
    seen.add(camera.id);
    if (placed.length >= (mobile ? 3 : 8)) break;
  }
  return placed;
}

export function stepPreview<T extends { id: string }>(group: readonly T[], current: string, direction: -1 | 1) {
  const index = group.findIndex(camera => camera.id === current);
  return index < 0 || group.length < 2 ? undefined : group[(index + direction + group.length) % group.length];
}
