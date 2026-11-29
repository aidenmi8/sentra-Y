import type { IptvChannel } from './iptv';

export interface IptvPlaylistState {
  country: string;
  phase: 'idle' | 'loading' | 'refreshing' | 'ready' | 'empty' | 'stale' | 'failed';
  snapshot: { channels: IptvChannel[]; timestamp: string | null } | null;
  notice: string | null;
}

export function initialIptvPlaylist(country: string): IptvPlaylistState {
  return { country, phase: 'idle', snapshot: null, notice: null };
}

export function createIptvPlaylist(
  country: string,
  onChange: (state: IptvPlaylistState) => void,
  fetcher: typeof fetch = fetch,
) {
  let state = initialIptvPlaylist(country);
  let active = false;
  let disposed = false;
  let pending: { controller: AbortController; before: IptvPlaylistState } | null = null;

  function publish(next: IptvPlaylistState) {
    state = next;
    onChange(next);
  }

  function cancel() {
    const previous = pending;
    pending = null;
    previous?.controller.abort();
    return previous?.before;
  }

  async function load(refresh: boolean) {
    if (!active || disposed || pending) return;
    const before = state;
    const request = { controller: new AbortController(), before };
    pending = request;
    publish({ ...before, phase: refresh ? 'refreshing' : 'loading', notice: null });

    let next: IptvPlaylistState;
    try {
      const query = new URLSearchParams({ country: before.country });
      if (refresh) query.set('refresh', '1');
      const response = await fetcher(`/api/iptv/channels?${query}`, { cache: 'no-store', signal: request.controller.signal });
      const payload = await response.json();
      if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : `HTTP ${response.status}`);
      if (payload?.country !== before.country || !Array.isArray(payload.channels) ||
          !payload.channels.every((channel: IptvChannel) => channel?.countryCode === before.country)) {
        throw new Error('Invalid IPTV playlist response');
      }

      const stale = payload.stale === true;
      const timestamp = !stale && typeof payload.timestamp === 'string' && Number.isFinite(Date.parse(payload.timestamp))
        ? payload.timestamp : null;
      const snapshot = stale && before.snapshot?.channels.length ? before.snapshot : { channels: payload.channels, timestamp };
      next = { country: before.country, phase: stale ? 'stale' : snapshot.channels.length ? 'ready' : 'empty', snapshot,
        notice: typeof payload.warning === 'string' && payload.warning ? payload.warning : stale ? 'Showing cached IPTV data.' : null };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unable to load IPTV channels';
      const notice = before.snapshot?.channels.length ? `Refresh failed: ${detail}. Showing the last available channels.` : detail;
      next = { ...before, phase: 'failed', notice };
    }

    // An abort can race with an already-resolved response; the current ticket owns all writes.
    if (pending !== request) return;
    pending = null;
    publish(next);
  }

  return {
    select(next: string, expectedCountry = state.country) {
      if (disposed || state.country !== expectedCountry || next === state.country) return;
      cancel();
      publish(initialIptvPlaylist(next));
      return load(false);
    },
    setActive(next: boolean) {
      if (disposed || active === next) return;
      active = next;
      if (!active) {
        const before = cancel();
        if (before) publish(before);
      } else if (!state.snapshot) {
        return load(false);
      }
    },
    refresh: () => load(true),
    dispose() {
      disposed = true;
      cancel();
    },
  };
}
