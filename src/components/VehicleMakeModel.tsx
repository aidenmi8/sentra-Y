'use client';

import { useEffect, useRef, useState } from 'react';
import { LogIn, RefreshCw, ScanSearch } from 'lucide-react';
import { prepareVehicleCrop } from '@/lib/cameras/vehicle-crop';
import type { Vehicle } from '@/lib/cameras/vehicle-vision';
import type { AccountModel } from '@/lib/oi/openrouter';
import { prepareOpenRouter, readOpenRouterSession } from '@/lib/oi/openrouter-session';

type Status =
  | { kind: 'idle' | 'checking' }
  | { kind: 'unknown' | 'error' | 'estimate'; message: string };

const FIELD = 'min-h-8 min-w-0 rounded border border-white/25 bg-black px-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-cyan-200';
const BUTTON = 'inline-flex min-h-8 items-center gap-1.5 rounded border border-cyan-300/45 px-2 font-medium text-cyan-100 hover:border-cyan-100 focus-visible:outline-2 focus-visible:outline-cyan-200 disabled:opacity-50';
type Catalog = { kind: 'ready'; models: AccountModel[] } | { kind: 'error'; message: string } | { kind: 'reconnect' };

function savedGeminiKey() {
  try { return window.localStorage.getItem('sentra-mi8-gemini-key')?.trim() ?? ''; }
  catch { return ''; }
}

function openRouterKey() {
  try { return readOpenRouterSession(window.sessionStorage); }
  catch { return ''; }
}

export default function VehicleMakeModel({ frame, vehicles }: { frame: Blob; vehicles: Vehicle[] }) {
  const cars = vehicles.flatMap((car, index) => car.kind === 'Car' ? [{ car, index }] : []);
  const [selection, setSelection] = useState(cars.length === 1 ? String(cars[0].index) : '');
  const [key, setKey] = useState('');
  const [provider, setProvider] = useState<'openrouter' | 'gemini'>('openrouter');
  const [open, setOpen] = useState(false);
  const [connected, setConnected] = useState(() => Boolean(openRouterKey()));
  const [connecting, setConnecting] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [retry, setRetry] = useState(0);
  const [model, setModel] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const active = useRef<AbortController | null>(null);
  const usingAccount = provider === 'openrouter';
  const models = catalog?.kind === 'ready' ? catalog.models : [];
  const pickedModel = models.some(item => item.id === model) ? model : models.length === 1 ? models[0].id : '';
  const needsConnection = !connected || catalog?.kind === 'reconnect';
  useEffect(() => () => { active.current?.abort(); active.current = null; }, []);
  useEffect(() => {
    if (!open || !usingAccount || !connected) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const credential = openRouterKey();
        if (!credential) { setCatalog({ kind: 'reconnect' }); return; }
        const res = await fetch('/api/oi/openrouter', {
          method: 'POST', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'X-OI-Key': credential },
          body: JSON.stringify({ action: 'vision-models' }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        });
        if (controller.signal.aborted) return;
        if (res.status === 401 || res.status === 403) { setCatalog({ kind: 'reconnect' }); return; }
        if (!res.ok) throw new Error('Catalog unavailable');
        const { models } = await res.json() as { models: AccountModel[] };
        if (!controller.signal.aborted) setCatalog({ kind: 'ready', models });
      } catch {
        if (!controller.signal.aborted) setCatalog({ kind: 'error', message: 'Could not load vision models.' });
      }
    })();
    return () => controller.abort();
  }, [open, usingAccount, connected, retry]);

  function reset() {
    active.current?.abort();
    active.current = null;
    setStatus({ kind: 'idle' });
  }

  async function connect() {
    reset();
    setConnecting(true);
    try {
      const url = await prepareOpenRouter(window.sessionStorage, new URL(window.location.href), window.crypto, Date.now(), 'camera');
      window.location.assign(url);
    } catch {
      setConnecting(false);
      setStatus({ kind: 'error', message: 'Could not start OpenRouter sign-in. Use HTTPS or localhost.' });
    }
  }

  async function check() {
    const selected = cars.find(({ index }) => String(index) === selection)?.car;
    if (!selected || active.current || (usingAccount && !pickedModel)) return;
    const run = new AbortController();
    active.current = run;
    setStatus({ kind: 'checking' });
    const publish = (next: Status) => { if (active.current === run) setStatus(next); };
    try {
      const crop = await prepareVehicleCrop(frame, selected);
      if (active.current !== run) return;
      if (!crop) {
        publish({ kind: 'unknown', message: 'The selected car is not clear enough to check.' });
        return;
      }
      const credential = usingAccount ? openRouterKey() : key.trim() || savedGeminiKey();
      if (!credential) {
        if (usingAccount) setCatalog({ kind: 'reconnect' });
        publish({ kind: 'error', message: usingAccount ? 'Connect OpenRouter to check this car.' : 'Enter a Gemini API key to check this car.' });
        return;
      }
      const headers: HeadersInit = usingAccount
        ? { 'Content-Type': 'image/jpeg', 'X-Vision-Provider': 'openrouter', 'X-Vision-Model': pickedModel, 'X-OI-Key': credential }
        : { 'Content-Type': 'image/jpeg', 'X-Gemini-Key': credential };
      const res = await fetch('/api/cctv/vehicle-make-model', {
        method: 'POST',
        cache: 'no-store',
        headers,
        body: crop,
        signal: AbortSignal.any([run.signal, AbortSignal.timeout(25_000)]),
      });
      if (active.current !== run) return;
      if (!res.ok) {
        if (usingAccount && res.status === 401) setCatalog({ kind: 'reconnect' });
        publish({ kind: 'error', message: res.status === 401 ? (usingAccount ? 'Reconnect your OpenRouter account.' : 'Check your Gemini API key.')
          : res.status === 402 ? 'OpenRouter credits or session limit reached.'
            : res.status === 429 ? 'Provider quota reached. Try again later.' : 'Make/model check unavailable. Try again.' });
        return;
      }
      const { estimate } = await res.json();
      if (typeof estimate?.make === 'string' && typeof estimate?.model === 'string') {
        publish({ kind: 'estimate', message: `${estimate.make} ${estimate.model}` });
      } else {
        publish({ kind: 'unknown', message: 'Not enough visible detail to distinguish a make and model.' });
      }
    } catch {
      publish({ kind: 'error', message: 'Make/model check unavailable. Try again.' });
    } finally {
      if (active.current === run) active.current = null;
    }
  }

  if (cars.length === 0) return null;
  return <details className="border-b border-white/10 bg-black text-white" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (event.currentTarget.open) setConnected(Boolean(openRouterKey()));
    else { reset(); setKey(''); setCatalog(null); }
  }}>
    <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-cyan-100 focus-visible:outline-2 focus-visible:outline-cyan-200">
      Car make / model
    </summary>
    <form onSubmit={event => { event.preventDefault(); void check(); }}
      className="grid max-h-[35vh] gap-2 overflow-y-auto px-3 pb-3 text-xs">
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <label className="grid min-w-0 gap-1 text-white/80">
          Car
          <select className={FIELD} value={selection} onChange={event => { reset(); setSelection(event.target.value); }}>
            <option value="">Choose a car</option>
            {cars.map(({ car, index }) => <option key={index} value={index}>Car {index + 1} ({car.paint})</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-white/80">
          Provider
          <select className={FIELD} value={provider} onChange={event => {
            reset(); setKey(''); setCatalog(null); setConnected(Boolean(openRouterKey()));
            setProvider(event.target.value === 'gemini' ? 'gemini' : 'openrouter');
          }}>
            <option value="openrouter">OpenRouter</option>
            <option value="gemini">Gemini API key</option>
          </select>
        </label>
      </div>
      {usingAccount ? needsConnection ? <div className="flex flex-wrap items-center gap-2">
        <button className={BUTTON} type="button" onClick={() => void connect()} disabled={connecting}>
          <LogIn className="h-4 w-4" /> {connecting ? 'Opening sign-in…' : 'Connect OpenRouter'}
        </button>
        {catalog?.kind === 'reconnect' && <span className="text-white/65">Sign-in expired or was rejected.</span>}
      </div> : catalog?.kind === 'ready' && models.length ? <label className="grid min-w-0 gap-1 text-white/80">
        Vision model
        <select className={FIELD} value={pickedModel} onChange={event => { reset(); setModel(event.target.value); }}>
          <option value="">Choose a vision model</option>
          {models.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label> : catalog ? <div className="flex flex-wrap items-center gap-2" role="status">
        <span>{catalog.kind === 'error' ? catalog.message : 'No compatible vision models on this account.'}</span>
        <button className={BUTTON} type="button" onClick={() => { setCatalog(null); setRetry(n => n + 1); }}>
          <RefreshCw className="h-3.5 w-3.5" /> Retry models
        </button>
      </div> : <span role="status" className="text-white/65">Loading vision models…</span>
        : <label className="grid min-w-0 gap-1 text-white/80">
          Gemini API key
          <input className={FIELD} type="password" value={key} autoComplete="off" maxLength={200}
            disabled={status.kind === 'checking'} placeholder="Optional if saved" onChange={event => setKey(event.target.value)} />
        </label>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!selection || status.kind === 'checking' || (usingAccount && !pickedModel)} className={BUTTON}>
          <ScanSearch className="h-4 w-4" /> {status.kind === 'checking' ? 'Checking…' : usingAccount ? 'Check with OpenRouter' : 'Check with Gemini'}
        </button>
        <span className="text-white/65">Sends the selected crop to {usingAccount ? 'OpenRouter' : 'Google'}.</span>
      </div>
      {status.kind === 'unknown' && <p role="status"><strong>Unknown</strong> · {status.message}</p>}
      {status.kind === 'estimate' && <p role="status"><strong>{status.message}</strong> · AI estimate</p>}
      {status.kind === 'error' && <p role="alert" className="text-rose-200">{status.message}</p>}
    </form>
  </details>;
}
