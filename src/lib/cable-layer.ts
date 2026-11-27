import type { CableFeedData } from './submarine-cables';

type CableSnapshot = CableFeedData & { stale?: boolean };

export type CableLayerState =
  | { phase: 'idle' | 'deferred' | 'loading' | 'failed'; snapshot: CableSnapshot | null }
  | { phase: 'ready' | 'empty' | 'stale' | 'partial'; snapshot: CableSnapshot };

type CableLayerEvent =
  | { type: 'deferred' | 'loading' | 'failed' }
  | { type: 'received'; snapshot: CableSnapshot };

export const INITIAL_CABLE_LAYER_STATE: CableLayerState = { phase: 'idle', snapshot: null };

function transition(state: CableLayerState, event: CableLayerEvent): CableLayerState {
  if (event.type !== 'received') return { phase: event.type, snapshot: state.snapshot };

  const { snapshot } = event;
  const previous = state.snapshot;
  if (previous && Date.parse(snapshot.timestamp) < Date.parse(previous.timestamp)) {
    return { phase: 'stale', snapshot: previous };
  }
  // A stale or partial empty result is not confirmation that the cables are gone.
  const usable = !snapshot.features.length && previous?.features.length ? previous : snapshot;
  if (snapshot.stale) return { phase: 'stale', snapshot: usable };
  if (snapshot.degraded) return { phase: 'partial', snapshot: usable };
  return { phase: snapshot.features.length ? 'ready' : 'empty', snapshot };
}

function isCableSnapshot(value: unknown): value is CableSnapshot {
  if (!value || typeof value !== 'object' || 'error' in value) return false;
  const snapshot = value as Partial<CableSnapshot>;
  return snapshot.type === 'FeatureCollection'
    && typeof snapshot.timestamp === 'string'
    && Number.isFinite(Date.parse(snapshot.timestamp))
    && typeof snapshot.degraded === 'boolean'
    && (snapshot.stale === undefined || typeof snapshot.stale === 'boolean')
    && Array.isArray(snapshot.features)
    && snapshot.features.every((feature) => feature?.type === 'Feature'
      && feature.geometry?.type === 'MultiLineString'
      && Array.isArray(feature.geometry.coordinates)
      && typeof feature.properties?.id === 'string');
}

interface CableLayerOptions {
  isHidden: () => boolean;
  onChange: (state: CableLayerState) => void;
  fetcher?: typeof fetch;
}

export function createCableLayer({ isHidden, onChange, fetcher = fetch }: CableLayerOptions) {
  let state: CableLayerState = INITIAL_CABLE_LAYER_STATE;
  let enabled = false;
  let disposed = false;
  let pending: AbortController | null = null;

  function dispatch(event: CableLayerEvent) {
    state = transition(state, event);
    onChange(state);
  }

  async function load() {
    if (!enabled || disposed || pending) return;
    if (isHidden()) {
      if (state.phase !== 'deferred') dispatch({ type: 'deferred' });
      return;
    }

    const request = new AbortController();
    pending = request;
    dispatch({ type: 'loading' });
    let event: CableLayerEvent;
    try {
      const response = await fetcher('/api/cables', { cache: 'no-store', signal: request.signal });
      if (!response.ok) throw new Error('Cable request failed');
      const payload: unknown = await response.json();
      if (!isCableSnapshot(payload)) throw new Error('Invalid cable response');
      event = { type: 'received', snapshot: payload };
    } catch {
      event = { type: 'failed' };
    }
    if (pending !== request) return;
    pending = null;
    dispatch(event);
  }

  return {
    setEnabled(next: boolean) {
      if (enabled === next || disposed) return;
      enabled = next;
      // Hiding the layer hides its geometry, not the shared in-flight result.
      if (enabled && state.phase !== 'ready' && state.phase !== 'empty') return load();
    },
    visibilityChanged() {
      if (state.phase === 'deferred') return load();
    },
    retry: load,
    dispose() {
      disposed = true;
      const request = pending;
      pending = null;
      request?.abort();
    },
  };
}
