type ExpansionEvent<T> =
  | { phase: 'loading' }
  | { phase: 'ready'; key: string; data: T; loading: boolean }
  | { phase: 'failed'; error: string; loading: boolean };

type ExpansionProperties = Partial<Record<'registration' | 'model' | 'icao24', string>>;

export function createEntityExpansionSession<T>(publish: (event: ExpansionEvent<T>) => void, fetcher: typeof fetch = fetch) {
  const pending = new Map<string, AbortController>();
  const expanded = new Set<string>();
  let disposed = false;

  return {
    async expand(type: string, id: string, properties?: ExpansionProperties) {
      const key = `${type}:${id}`;
      if (disposed || pending.has(key) || expanded.has(key)) return;

      const request = new AbortController();
      pending.set(key, request);
      publish({ phase: 'loading' });
      let result: { data: T } | { error: string };
      try {
        const params = new URLSearchParams({ type, id });
        for (const field of ['registration', 'model', 'icao24'] as const) {
          const value = properties?.[field];
          if (value) params.set(field, value);
        }
        const res = await fetcher(`/api/entity/expand?${params}`, { cache: 'no-store', signal: request.signal });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error || `HTTP ${res.status}`);
        }
        result = { data: await res.json() };
      } catch (error) {
        result = { error: error instanceof Error ? error.message : 'Expansion failed' };
      }

      // Canceling transport alone cannot stop a response body that is already resolving.
      if (pending.get(key) !== request) return;
      pending.delete(key);
      const loading = pending.size > 0;
      if ('error' in result) {
        publish({ phase: 'failed', error: result.error, loading });
      } else {
        expanded.add(key);
        publish({ phase: 'ready', key, data: result.data, loading });
      }
    },
    dispose() {
      disposed = true;
      for (const request of pending.values()) request.abort();
      pending.clear();
    },
  };
}
