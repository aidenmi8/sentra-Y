import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import {
  createAisOverviewCache, dedupeAisOverview, readAisOverviewPosition,
  type AisOverviewPosition,
} from '@/lib/ais-overview';

export const dynamic = 'force-dynamic';

const TILE_ZOOM = 2;
const TILE_ORIGIN = 'https://ais.openwaters.io/v1/vessels/tiles';
const TILE_FILTERS = '?kind=vessel&max_age=6h&max_age_moving=6h';
const MAX_TILE_BYTES = 2 * 1024 * 1024;

async function readTile(x: number, y: number): Promise<AisOverviewPosition[]> {
  const response = await fetch(`${TILE_ORIGIN}/${TILE_ZOOM}/${x}/${y}${TILE_FILTERS}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok || Number(response.headers.get('content-length')) > MAX_TILE_BYTES) {
    throw new Error('Open Waters tile unavailable');
  }
  const receivedAt = Date.now();
  const date = Date.parse(response.headers.get('date') ?? '');
  const age = Number(response.headers.get('age'));
  const tileAt = Math.min(
    receivedAt,
    Number.isFinite(date) ? date : receivedAt,
    Number.isFinite(age) && age >= 0 ? receivedAt - age * 1000 : receivedAt,
  );
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length > MAX_TILE_BYTES) throw new Error('Open Waters tile is too large');
  const layer = new VectorTile(new PbfReader(data)).layers.vessels;
  const positions: AisOverviewPosition[] = [];
  for (let i = 0; layer && i < layer.length; i++) {
    const feature = layer.feature(i);
    if (feature.type !== 1) continue;
    const { geometry } = feature.toGeoJSON(x, y, TILE_ZOOM);
    if (geometry.type !== 'Point') continue;
    const position = readAisOverviewPosition(feature.properties, geometry.coordinates, tileAt);
    if (position) positions.push(position);
  }
  return positions;
}

async function loadOverview() {
  const width = 2 ** TILE_ZOOM;
  const positions: AisOverviewPosition[] = [];
  // One row at a time bounds upstream concurrency to four requests.
  for (let y = 0; y < width; y++) {
    const row = await Promise.all(Array.from({ length: width }, (_, x) => readTile(x, y)));
    for (const tile of row) positions.push(...tile);
  }
  return dedupeAisOverview(positions);
}

const getOverview = createAisOverviewCache(loadOverview);

export async function GET() {
  const result = await getOverview();
  return Response.json(result, {
    status: result.snapshot ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
