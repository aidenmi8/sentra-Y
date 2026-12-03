export const AIS_OVERVIEW_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const AIS_OVERVIEW_RETRY_MS = 60_000;

export type AisOverviewPosition = {
  mmsi: string;
  name?: string;
  lat: number;
  lng: number;
  reportedAt: number;
  source?: string;
};

export type AisOverviewSnapshot = {
  capturedAt: number;
  ships: AisOverviewPosition[];
};

export type AisOverviewResponse = {
  snapshot: AisOverviewSnapshot | null;
  stale: boolean;
  nextRefreshAt: number;
};

export function readAisOverviewPosition(
  properties: Record<string, unknown>, coordinates: number[], tileAt: number,
): AisOverviewPosition | null {
  const { mmsi, name, age_s: age, source } = properties;
  const [lng, lat] = coordinates;
  const id = typeof mmsi === 'number' || typeof mmsi === 'string' ? String(mmsi) : '';
  if (!/^[1-9]\d{8}$/.test(id) || !Number.isFinite(lng) || !Number.isFinite(lat) ||
      Math.abs(lng) > 180 || Math.abs(lat) > 90 ||
      typeof age !== 'number' || !Number.isFinite(age) || age < 0 ||
      age * 1000 > AIS_OVERVIEW_INTERVAL_MS || !Number.isFinite(tileAt)) return null;
  return {
    mmsi: id, lat, lng, reportedAt: Math.floor(tileAt - age * 1000),
    name: typeof name === 'string' ? name.trim().slice(0, 64) || undefined : undefined,
    source: typeof source === 'string' ? source.split(/[:/]/, 1)[0].slice(0, 24) || undefined : undefined,
  };
}

export function dedupeAisOverview(positions: Iterable<AisOverviewPosition>): AisOverviewPosition[] {
  const distinct = new Map<string, AisOverviewPosition>();
  for (const position of positions) {
    const previous = distinct.get(position.mmsi);
    if (!previous || previous.reportedAt < position.reportedAt) distinct.set(position.mmsi, position);
  }
  return [...distinct.values()];
}

export function formatAisPositionAge(reportedAt: number, now = Date.now()): string {
  if (!Number.isFinite(reportedAt)) return 'Unknown';
  const minutes = Math.max(0, Math.floor((now - reportedAt) / 60_000));
  if (minutes < 1) return 'Less than a minute ago';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m ago`;
}

export function createAisOverviewCache(load: () => Promise<AisOverviewPosition[]>, now = Date.now) {
  let snapshot: AisOverviewSnapshot | null = null;
  let retryAt = 0;
  let inFlight: Promise<void> | null = null;

  async function refresh() {
    try {
      const ships = await load();
      if (!ships.length) throw new Error('Empty worldwide AIS snapshot');
      snapshot = { capturedAt: now(), ships };
      retryAt = 0;
    } catch {
      // Keep the last complete snapshot rather than publishing partial coverage.
      retryAt = now() + AIS_OVERVIEW_RETRY_MS;
    }
  }

  return async function getOverview(): Promise<AisOverviewResponse> {
    const expired = !snapshot || now() >= snapshot.capturedAt + AIS_OVERVIEW_INTERVAL_MS;
    if (expired && now() >= retryAt) {
      inFlight ??= refresh().finally(() => { inFlight = null; });
      await inFlight;
    }
    const stale = Boolean(snapshot && now() >= snapshot.capturedAt + AIS_OVERVIEW_INTERVAL_MS);
    return {
      snapshot, stale,
      nextRefreshAt: snapshot && !stale ? snapshot.capturedAt + AIS_OVERVIEW_INTERVAL_MS : retryAt,
    };
  };
}
