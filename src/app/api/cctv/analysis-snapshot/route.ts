import { analysisSnapshot } from '@/lib/cameras/analysis-snapshot';

export const runtime = 'nodejs';
const LIMIT = 1_500_000;
const CAPACITY = 32;
const TIMEOUT = 7_000;
type Photo = { data: ArrayBuffer; until: number };
const cache = new Map<string, Photo>();
const active = new Map<string, Promise<Photo>>();

async function fetchPhoto(source: { url: string; freshFor: number }): Promise<Photo> {
  const res = await fetch(source.url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > LIMIT
    || !/^image\/jpe?g(?:\s*;|$)/i.test(res.headers.get('content-type') ?? '')) {
    void res.body?.cancel().catch(() => {});
    throw new Error('Snapshot unavailable');
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let count = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > LIMIT) { await reader.cancel(); throw new Error('Snapshot too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(count);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Error('Not a JPEG');
  return { data: bytes.buffer, until: Date.now() + source.freshFor * 1000 };
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  const source = id.length <= 24 ? analysisSnapshot(id) : null;
  if (!source) return new Response(null, { status: 404 });
  try {
    let photo = cache.get(id);
    if (!photo || photo.until <= Date.now()) {
      let work = active.get(id);
      if (!work) {
        if (active.size >= 4) return new Response(null, { status: 429 });
        work = fetchPhoto(source).then(frame => {
          cache.delete(id);
          cache.set(id, frame);
          if (cache.size > CAPACITY) cache.delete(cache.keys().next().value!);
          return frame;
        }).finally(() => active.delete(id));
        active.set(id, work);
      }
      photo = await work;
    }
    return new Response(photo.data, { headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': `private, max-age=${Math.max(0, Math.floor((photo.until - Date.now()) / 1000))}`,
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch { return new Response(null, { status: 502 }); }
}
