import sax from 'sax';
import type { CctvCamera } from './types';

const CATALOG = 'https://informo.madrid.es/informo/tmadrid/CCTV.kml';
const ATTRIBUTION = 'https://datos.madrid.es/dataset/202088-0-trafico-camaras/information';
const MAX_KML_BYTES = 1_500_000;
const TIMEOUT_MS = 8_000;
const SNAPSHOT_MS = 300_000;
const CACHE_MS = 60 * 60_000;
type MadridCamera = CctvCamera & { refresh_ms: number };

export function parseMadridCameras(xml: string): MadridCamera[] {
  if (xml.length > MAX_KML_BYTES) throw new Error('Madrid camera catalog exceeds the size limit.');
  const parser = sax.parser(true);
  const stack: string[] = [];
  const cameras = new Map<string, MadridCamera>();
  let row: { number: string; name: string; coords: string } | null = null;
  let field: 'number' | 'name' | null = null;
  parser.ondoctype = () => { throw new Error('DOCTYPE is not supported in the Madrid camera catalog.'); };
  parser.onerror = error => { throw error; };
  parser.onopentag = tag => {
    const element = tag.name.split(':').at(-1)!.toLowerCase();
    stack.push(element);
    if (element === 'placemark') row = { number: '', name: '', coords: '' };
    if (row && element === 'data' && stack.at(-2) === 'extendeddata') {
      const name = String(tag.attributes.name).toLowerCase();
      field = name === 'numero' ? 'number' : name === 'nombre' ? 'name' : null;
    }
  };
  parser.ontext = parser.oncdata = text => {
    if (!row) return;
    if (stack.at(-1) === 'value' && stack.at(-2) === 'data' && field) row[field] += text;
    if (stack.at(-1) === 'coordinates' && stack.at(-2) === 'point') row.coords += text;
  };
  parser.onclosetag = () => {
    const element = stack.pop();
    if (element === 'data') field = null;
    if (element !== 'placemark' || !row) return;
    const { number: rawNumber, coords, name } = row;
    row = null;
    const number = rawNumber.trim();
    const [lng, lat] = coords.trim().split(/\s+/, 1)[0].split(',').map(Number);
    if (!/^\d{1,8}$/.test(number) || !(lat >= 40.22 && lat <= 40.68 && lng >= -3.95 && lng <= -3.45)) return;
    const id = `madrid-${number}`;
    cameras.set(id, { id, lat, lng, name: name.trim() || `Madrid ${number}`, city: 'Madrid', country: 'Spain',
      feed_url: `https://informo.madrid.es/cameras/Camara${number}.jpg`,
      external_url: ATTRIBUTION, source: 'Ayuntamiento de Madrid', stream_type: 'jpg', refresh_ms: SNAPSHOT_MS });
  };
  parser.write(xml).close();
  return [...cameras.values()];
}

let saved: MadridCamera[] = [];
let retryAt = 0;
let pending: Promise<MadridCamera[]> | null = null;

export function fetchMadridCameras(): Promise<MadridCamera[]> {
  if (pending) return pending;
  if (Date.now() < retryAt) return Promise.resolve(saved);
  pending = (async () => {
    try {
      const res = await fetch(CATALOG, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error', cache: 'no-store' });
      if (!res.ok || !res.body) throw new Error('Madrid camera catalog unavailable.');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0;
      let xml = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > MAX_KML_BYTES) {
            await reader.cancel();
            throw new Error('Madrid camera catalog exceeds the size limit.');
          }
          xml += decoder.decode(value, { stream: true });
        }
      } finally { reader.releaseLock(); }
      const result = parseMadridCameras(xml + decoder.decode());
      if (!result.length) throw new Error('Madrid camera catalog returned no usable cameras.');
      saved = result;
      retryAt = Date.now() + CACHE_MS;
    } catch {
      retryAt = Date.now() + 60_000;
    } finally { pending = null; }
    return saved;
  })();
  return pending;
}
