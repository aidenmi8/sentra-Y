'use client';

import { useEffect, useRef, useState } from 'react';
import { ScanSearch } from 'lucide-react';
import { prepareVehicleCrop } from '@/lib/cameras/vehicle-crop';
import type { Vehicle } from '@/lib/cameras/vehicle-vision';

type Status =
  | { kind: 'idle' | 'checking' }
  | { kind: 'unknown' | 'error' | 'estimate'; message: string };

const FIELD = 'min-h-8 min-w-0 rounded border border-white/25 bg-black px-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-cyan-200';

function savedGeminiKey() {
  try { return window.localStorage.getItem('sentra-mi8-gemini-key')?.trim() ?? ''; }
  catch { return ''; }
}

export default function VehicleMakeModel({ frame, vehicles }: { frame: Blob; vehicles: Vehicle[] }) {
  const cars = vehicles.flatMap((car, index) => car.kind === 'Car' ? [{ car, index }] : []);
  const [selection, setSelection] = useState(cars.length === 1 ? String(cars[0].index) : '');
  const [key, setKey] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, []);

  function reset() {
    active.current?.abort();
    active.current = null;
    setStatus({ kind: 'idle' });
  }

  async function check() {
    const selected = cars.find(({ index }) => String(index) === selection)?.car;
    if (!selected || active.current) return;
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
      const credential = key.trim() || savedGeminiKey();
      if (!credential) {
        publish({ kind: 'error', message: 'Enter a Gemini API key to check this car.' });
        return;
      }
      const res = await fetch('/api/cctv/vehicle-make-model', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'image/jpeg', 'x-gemini-key': credential },
        body: crop,
        signal: AbortSignal.any([run.signal, AbortSignal.timeout(25_000)]),
      });
      if (!res.ok) {
        publish({ kind: 'error', message: res.status === 401 ? 'Check your Gemini API key.'
          : res.status === 429 ? 'Gemini quota reached. Try again later.' : 'Make/model check unavailable. Try again.' });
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
    if (!event.currentTarget.open) { reset(); setKey(''); }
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
          Gemini API key
          <input className={FIELD} type="password" value={key} autoComplete="off" maxLength={200}
            disabled={status.kind === 'checking'} placeholder="Optional if saved" onChange={event => setKey(event.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!selection || status.kind === 'checking'}
          className="inline-flex min-h-8 items-center gap-1.5 rounded border border-cyan-300/45 px-2 font-medium text-cyan-100 hover:border-cyan-100 focus-visible:outline-2 focus-visible:outline-cyan-200 disabled:opacity-50">
          <ScanSearch className="h-4 w-4" /> {status.kind === 'checking' ? 'Checking…' : 'Check with Gemini'}
        </button>
        <span className="text-white/65">Sends the selected crop to Google.</span>
      </div>
      {status.kind === 'unknown' && <p role="status"><strong>Unknown</strong> · {status.message}</p>}
      {status.kind === 'estimate' && <p role="status"><strong>{status.message}</strong> · AI estimate</p>}
      {status.kind === 'error' && <p role="alert" className="text-rose-200">{status.message}</p>}
    </form>
  </details>;
}
