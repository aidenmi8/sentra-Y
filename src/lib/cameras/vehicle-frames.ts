import { analysisSnapshot } from './analysis-snapshot';

export type CameraMedia = { id: string; still?: string; video: HTMLVideoElement | null };
const MAX_SIDE = 1280; // Preserve source pixels for paint and detail crops; the detector resizes each tile.
const LIMIT = 1_500_000;

function capture(source: CanvasImageSource, width: number, height: number, kind: 'Video frame' | 'Snapshot') {
  if (width < 1 || height < 1) throw new Error('Camera frame is not ready.');
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser cannot read camera frames.');
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { canvas, rgba: ctx.getImageData(0, 0, canvas.width, canvas.height).data, kind };
}

function usableStill(camera: CameraMedia): URL | null {
  try {
    const url = new URL(camera.still ?? '');
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const known = analysisSnapshot(camera.id);
    if (known) {
      const source = new URL(known.url);
      if (url.origin === source.origin && url.pathname.toLowerCase() === source.pathname.toLowerCase()) {
        return new URL(`/api/cctv/analysis-snapshot?id=${encodeURIComponent(camera.id)}`, window.location.origin);
      }
    }
    return url;
  } catch { return null; }
}

export async function captureCameraFrame(camera: CameraMedia, signal: AbortSignal) {
  const video = camera.video;
  if (video && video.readyState >= 2 && video.videoWidth > 0 && !video.error) {
    try { return capture(video, video.videoWidth, video.videoHeight, 'Video frame'); }
    catch { /* A cross-origin video can play without allowing the page to read its pixels. */ }
  }
  const url = usableStill(camera);
  if (!url) throw new Error('This feed does not expose a readable camera frame.');
  try {
    const res = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
      redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    if (!res.ok || Number(res.headers.get('content-length')) > LIMIT) throw new Error('Unavailable snapshot');
    const image = await res.blob();
    if (!/^image\/(jpe?g|png|webp)\b/i.test(image.type) || image.size > LIMIT) throw new Error('Unsupported snapshot');
    const bitmap = await createImageBitmap(image);
    try { return capture(bitmap, bitmap.width, bitmap.height, 'Snapshot'); }
    finally { bitmap.close(); }
  } catch {
    throw new Error('No readable frame from this camera. The feed may be offline or restrict frame access.');
  }
}

export function frameBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Could not display the analyzed frame.')),
    'image/jpeg', 0.85,
  ));
}
