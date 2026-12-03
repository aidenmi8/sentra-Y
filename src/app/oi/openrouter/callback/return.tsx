'use client';

import { useEffect, useRef } from 'react';
import { OPENROUTER_CALLBACK, saveOpenRouterSession, takeOpenRouterCallback } from '@/lib/oi/openrouter-session';

export default function OpenRouterCallback() {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const query = new URLSearchParams(window.location.search);
    window.history.replaceState(null, '', OPENROUTER_CALLBACK);
    async function complete() {
      let destination = '/';
      let status = 'failed';
      let camera = false;
      try {
        const result = takeOpenRouterCallback(window.sessionStorage, query);
        if (result) {
          destination = result.returnTo;
          camera = result.consumer === 'camera';
          const response = await fetch('/api/oi/openrouter', {
            method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'exchange', code: result.code, verifier: result.verifier }),
            signal: AbortSignal.timeout(15_000),
          });
          if (!response.ok) throw new Error('OpenRouter exchange failed');
          const { key } = await response.json();
          saveOpenRouterSession(window.sessionStorage, key);
          status = 'connected';
        }
      } catch { /* Return with a redacted connection status, never the provider response. */ }
      const returnUrl = new URL(destination, window.location.origin);
      if (!camera || status === 'failed') returnUrl.searchParams.set('oiAuth', status);
      window.location.replace(returnUrl);
    }
    void complete();
  }, []);
  return <main className="grid min-h-dvh place-items-center px-4 text-sm text-white/80">
    <p role="status">Connecting OpenRouter…</p>
  </main>;
}
