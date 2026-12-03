import { useEffect, useState } from 'react';
import {
  AIS_OVERVIEW_INTERVAL_MS, AIS_OVERVIEW_RETRY_MS,
  type AisOverviewResponse, type AisOverviewSnapshot,
} from './ais-overview';

export type AisOverviewState = {
  snapshot: AisOverviewSnapshot | null;
  status: 'loading' | 'ready' | 'stale' | 'failed';
};

export function useAisOverview(enabled: boolean): AisOverviewState {
  const [state, setState] = useState<AisOverviewState>({ snapshot: null, status: 'loading' });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function refresh() {
      let nextAt = Date.now() + AIS_OVERVIEW_RETRY_MS;
      try {
        const response = await fetch('/api/maritime/overview', { signal: controller.signal, cache: 'no-store' });
        const result: AisOverviewResponse = await response.json();
        if (controller.signal.aborted) return;
        if (Number.isFinite(result.nextRefreshAt)) nextAt = result.nextRefreshAt;
        setState(previous => {
          const snapshot = result.snapshot ?? previous.snapshot;
          return {
            snapshot,
            status: !snapshot ? 'failed' : (!response.ok || result.stale || !result.snapshot) ? 'stale' : 'ready',
          };
        });
      } catch {
        if (controller.signal.aborted) return;
        setState(previous => ({ ...previous, status: previous.snapshot ? 'stale' : 'failed' }));
      } finally {
        if (!controller.signal.aborted) {
          timer = setTimeout(refresh, Math.max(1000, Math.min(nextAt - Date.now(), AIS_OVERVIEW_INTERVAL_MS)));
        }
      }
    }

    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled]);

  return state;
}
