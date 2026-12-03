'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ScanLine, Square, Timer, X } from 'lucide-react';
import { captureCameraFrame, frameBlob, type CameraMedia } from '@/lib/cameras/vehicle-frames';
import { addReading, frameSignature, SAMPLE_MS, WATCH_MS, type Paint, type Vehicle, type WatchReading } from '@/lib/cameras/vehicle-vision';
import type { VisionReply, VisionRequest } from '@/lib/cameras/vehicle-vision.worker';
import { COUNT_LINE, PassageCounter } from '@/lib/cameras/passage-counter';
import { startYoloVideo } from '@/lib/cameras/useYoloVideo';
import type { VideoReading } from '@/lib/cameras/yolo-video';
import VehicleMakeModel from './VehicleMakeModel';

type Result = { url: string; blob: Blob; width: number; height: number; kind: 'Video frame' | 'Snapshot'; vehicles: Vehicle[] };
type Run = { worker?: Worker; cancel: AbortController; clock?: number; end?: number; timer?: number };
type Phase = 'idle' | 'loading' | 'analyzing' | 'watching' | 'complete' | 'stopped' | 'failed';
const EMPTY: WatchReading = { frames: 0, peak: 0 };
const BUTTON = 'inline-flex min-h-8 items-center gap-1.5 rounded border border-cyan-300/45 bg-black/90 px-2 text-xs font-medium text-cyan-100 hover:border-cyan-100 focus-visible:outline-2 focus-visible:outline-cyan-200';
const SWATCH: Record<Paint, string> = {
  Black: '#121818', Gray: '#a2a7a7', White: '#eee', Red: '#fb6064', Orange: '#f3a351',
  Yellow: '#f9dd68', Green: '#64cd85', Blue: '#60a6ef', Purple: '#b690de', Unknown: '#7a858c',
};

function work(worker: Worker, payload: VisionRequest, signal: AbortSignal, transfer: Transferable[] = []) {
  return new Promise<VisionReply>((resolve, reject) => {
    const close = () => {
      signal.removeEventListener('abort', abort);
      worker.removeEventListener('message', success);
      worker.removeEventListener('error', failure);
      worker.removeEventListener('messageerror', failure);
    };
    const abort = () => { close(); reject(new Error('Vehicle analysis timed out or was stopped.')); };
    const failure = () => { close(); reject(new Error('On-device analysis is unavailable in this browser.')); };
    const success = (e: MessageEvent<VisionReply>) => {
      close();
      if (e.data.type === 'error') reject(new Error(e.data.message));
      else resolve(e.data);
    };
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    worker.addEventListener('message', success, { once: true });
    worker.addEventListener('error', failure, { once: true });
    worker.addEventListener('messageerror', failure, { once: true });
    try { worker.postMessage(payload, transfer); } catch { failure(); }
  });
}

function shutdown(run: Run) {
  run.cancel.abort();
  run.worker?.terminate();
  if (run.clock !== undefined) window.clearInterval(run.clock);
  if (run.end !== undefined) window.clearTimeout(run.end);
  if (run.timer !== undefined) window.clearTimeout(run.timer);
}

function Frame({ result, numbered, countLine }: { result: Result; numbered: boolean; countLine: boolean }) {
  const { width, height, vehicles, url } = result;
  const fontSize = Math.max(9, width * 0.016);
  return <div className="pointer-events-none absolute inset-0 z-30 bg-black" data-vehicle-analysis-frame>
    <svg className="h-full w-full" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Analyzed frame: ${vehicles.length} vehicles`}>
      <image href={url} width={width} height={height} />
      {countLine && <line x1="0" x2={width} y1={height * COUNT_LINE} y2={height * COUNT_LINE}
        stroke="#facc15" strokeDasharray="8 5" vectorEffect="non-scaling-stroke" />}
      {vehicles.map(({ box, paint, kind }, i) => {
        const x = box.x * width, y = box.y * height;
        const caption = kind === 'Car' ? `${paint} car` : kind;
        const text = numbered ? `${i + 1} · ${caption}` : caption;
        const label = box.w * width >= fontSize * text.length * .58 ? text : numbered ? String(i+1) : '';
        return <g key={i} data-vehicle-box>
          <title>{kind} {i + 1}: {paint}</title>
          <rect x={x} y={y} width={box.w * width} height={box.h * height} fill="none"
            stroke="#22d3ee" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          {label && <text x={x + 1} y={Math.max(fontSize, y - 2)} fontSize={fontSize} fontWeight="600"
            fill="#cffafe" stroke="#061621" strokeWidth="2" paintOrder="stroke">{label}</text>}
        </g>;
      })}
    </svg>
  </div>;
}

export default function CameraVision({ media, makeModelTarget }: { media: CameraMedia; makeModelTarget: HTMLElement | null }) {
  const sources = useRef(media);
  const current = useRef<Run | null>(null);
  const overlay = useRef<HTMLCanvasElement | null>(null);
  const [live, setLive] = useState<VideoReading | null>(null);
  const displayed = useRef<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [watch, setWatch] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [summary, setSummary] = useState<WatchReading>(EMPTY);
  const [passages, setPassages] = useState<{ up: number; down: number } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { sources.current = media; }, [media]);
  useEffect(() => () => {
    if (current.current) shutdown(current.current);
    current.current = null;
    if (displayed.current) URL.revokeObjectURL(displayed.current);
    displayed.current = null;
  }, []);

  const active = phase === 'loading' || phase === 'analyzing' || phase === 'watching';
  const paints = new Map<Paint, number>();
  for (const car of result?.vehicles ?? []) {
    if (car.kind === 'Car') paints.set(car.paint, (paints.get(car.paint) ?? 0) + 1);
  }
  for (const b of live?.boxes ?? []) {
    if (b.label === 'car') paints.set(b.paint ?? 'Unknown', (paints.get(b.paint ?? 'Unknown') ?? 0) + 1);
  }
  const count = live?.boxes.length ?? result?.vehicles.length ?? 0;

  function stop(run: Run, next: Phase) {
    if (current.current !== run) return;
    current.current = null;
    shutdown(run);
    setPhase(next);
  }

  function clearFrame() {
    if (displayed.current) URL.revokeObjectURL(displayed.current);
    displayed.current = null;
    setResult(null);
  }

  async function start(watching: boolean) {
    if (current.current) return;
    clearFrame(); setLive(null); setSummary(EMPTY); setPassages(null); setError(''); setWatch(watching); setSeconds(0);
    const run: Run = { cancel: new AbortController() };
    function snapshotWorker() {
      return run.worker ??= new Worker(new URL('../lib/cameras/vehicle-vision.worker.ts', import.meta.url));
    }
    current.current = run;
    setPhase('loading');
    const signal = run.cancel.signal;
    const seen = new Set<string>();
    let reading = EMPTY;
    const counter = new PassageCounter();
    let prevVideo: { media: HTMLVideoElement; time: number; at: number; size: string } | null = null;
    const schedule = (delay = SAMPLE_MS) => { run.timer = window.setTimeout(() => { void sample(); }, delay); };
    async function sample(final = false) {
      if (current.current !== run) return;
      // Hidden tabs do not keep taking samples, and no inference overlaps the previous one.
      try {
        if (!watching || !document.hidden) {
          const frame = await captureCameraFrame(sources.current, signal).catch(failure => {
            if (!watching) throw failure;
            return null;
          });
          if (current.current !== run) return;
          if (!frame) {
            if (final) { stop(run, 'complete'); return; }
            prevVideo = null; schedule(); return;
          }
          const { width, height } = frame.canvas;
          const video = frame.kind === 'Video frame' ? sources.current.video : null;
          const at = performance.now(), time = video?.currentTime ?? 0, size = `${width}:${height}`;
          if (!video) prevVideo = null;
          const signature = frameSignature(frame.rgba, width, height);
          if (final || !seen.has(signature)) {
            const reply = await work(snapshotWorker(), { type: 'analyze', width, height, rgba: frame.rgba, detail: !watching },
              AbortSignal.any([signal, AbortSignal.timeout(watching ? 12_000 : 45_000)]), [frame.rgba.buffer]);
            if (reply.type !== 'result' || current.current !== run) return;
            const blob = await frameBlob(frame.canvas);
            if (current.current !== run) return;
            const url = URL.createObjectURL(blob);
            if (displayed.current) URL.revokeObjectURL(displayed.current);
            displayed.current = url;
            setLive(null); setResult({ url, blob, width, height, kind: frame.kind, vehicles: reply.vehicles });
            if (watching && video && !final) {
              const continuous = prevVideo && prevVideo.media === video && prevVideo.size === size
                && at - prevVideo.at < 2400 && time > prevVideo.time && time - prevVideo.time < 2.4;
              if (!continuous) counter.breakSequence();
              const total = counter.observe(reply.vehicles.map(v => v.box), at);
              if (continuous) setPassages(total);
              prevVideo = { media: video, time, at, size };
            }
            if (!final) reading = addReading(seen, signature, reply.vehicles.length, reading);
            setSummary(reading);
          }
          if (watching && video && !final) { schedule(100); return; }
        }
        if (!watching || final) { stop(run, 'complete'); return; }
        schedule();
      } catch (failure) {
        if (current.current !== run) return;
        setError(failure instanceof Error ? failure.message : 'Vehicle analysis failed.');
        stop(run, 'failed');
      }
    }
    function clock(onEnd: () => void) {
      if (run.clock !== undefined) return;
      const startTime = performance.now();
      run.clock = window.setInterval(() => setSeconds(Math.min(30, Math.floor((performance.now() - startTime) / 1000))), 250);
      run.end = window.setTimeout(() => {
        setSeconds(30);
        onEnd();
      }, WATCH_MS);
    }
    let releaseLive: (() => void) | undefined;
    function endWatch() {
      if (releaseLive) {
        releaseLive(); releaseLive = undefined; setPhase('analyzing');
        void sample(true); // One matched final still keeps the crop inspector available.
      } else {
        if (reading.frames === 0) setError('No readable frame was analyzed during this watch.');
        stop(run, reading.frames === 0 ? 'failed' : 'complete');
      }
    }
    async function sampled() {
      try {
        setLive(null);
        await work(snapshotWorker(), { type: 'prepare' }, AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
        if (current.current !== run) return;
        setPhase(watching ? 'watching' : 'analyzing');
        if (watching) clock(endWatch);
        await sample();
      } catch (failure) {
        if (current.current !== run) return;
        setError(failure instanceof Error ? failure.message : 'Vehicle analysis failed.');
        stop(run, 'failed');
      }
    }
    const video = sources.current.video;
    if (watching && video && video.readyState >= 2 && overlay.current) {
      let previousTime = -Infinity, lastUI = -Infinity;
      try {
        releaseLive = startYoloVideo({
          source: 'playback', video, canvas: overlay.current, signal, countLine: true, confidence: .30,
          onReading: r => {
            if (current.current !== run || document.hidden || r.timestamp === previousTime) return;
            const continuous = r.timestamp > previousTime && r.timestamp - previousTime < 2_400_000;
            if (!continuous) counter.breakSequence();
            const total = counter.observe(r.boxes, r.timestamp / 1000);
            previousTime = r.timestamp;
            reading = { frames: reading.frames + 1, peak: Math.max(reading.peak, r.boxes.length) };
            if (performance.now() - lastUI > 200) {
              setLive(r); setSummary(reading); if (continuous) setPassages(total);
              lastUI = performance.now();
            }
            setPhase('watching');
            clock(endWatch);
          },
          onError: () => { if (current.current === run) { releaseLive = undefined; counter.breakSequence(); void sampled(); } },
        });
        return;
      } catch { /* No transferable video support: use the existing snapshot path. */ }
    }
    await sampled();
  }

  return <>
    <canvas ref={overlay} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 h-full w-full" />
    {result && <Frame result={result} numbered={!active} countLine={watch && result.kind === 'Video frame'} />}
    {result && !active && makeModelTarget && createPortal(
      <VehicleMakeModel key={result.url} frame={result.blob} vehicles={result.vehicles} />, makeModelTarget,
    )}
    {(result || live) && <div className="pointer-events-none absolute inset-x-2 top-2 z-40 max-w-fit rounded border border-cyan-300/50 bg-black/90 px-2 py-1 text-xs text-white">
      <span data-vehicle-count>{count} {count === 1 ? 'vehicle' : 'vehicles'} in frame</span>
      <span className="ml-2 text-white/65" title={live ? `${live.backend} · ${live.fps.toFixed(1)} fps · ${Math.round(live.latencyMs)} ms · ${live.dropped} dropped at worker` : undefined}>{live ? 'Video frame' : result?.kind} · On-device</span>
      {watch && (live || result?.kind === 'Video frame') && <p className="text-amber-200">Line crossings: {passages ? `↑ ${passages.up} · ↓ ${passages.down}` : 'Awaiting continuous video'}</p>}
      {paints.size > 0 && <ul className="mt-1 flex max-w-[min(300px,72vw)] flex-wrap gap-x-2 gap-y-0.5 text-[10px]">
        {[...paints].sort((a, b) => b[1] - a[1]).map(([paint, count]) => <li key={paint} className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm border border-white/50" style={{ background: SWATCH[paint] }} />
          {count} {paint}
        </li>)}
      </ul>}
    </div>}
    <div className="absolute inset-x-2 bottom-2 z-40 flex flex-wrap items-end gap-1.5">
      {active ? <button type="button" className={BUTTON} onClick={() => { if (current.current) { stop(current.current, 'stopped'); setLive(null); } }}>
        <Square className="h-3 w-3" /> Stop
      </button> : <>
        <button type="button" className={BUTTON} onClick={() => void start(false)}><ScanLine className="h-4 w-4" /> Analyze</button>
        <button type="button" className={BUTTON} onClick={() => void start(true)}><Timer className="h-4 w-4" /> Watch 30s</button>
      </>}
      {result && !active && <button type="button" className={BUTTON} aria-label="Return to camera feed" title="Return to camera feed"
        onClick={() => { clearFrame(); setPhase('idle'); setSummary(EMPTY); setError(''); setWatch(false); }}>
        <X className="h-4 w-4" />
      </button>}
      {phase !== 'idle' && <p role="status" className="max-w-full rounded bg-black/90 px-2 py-1 text-[10px] text-white/85">
        {phase === 'loading' ? 'Preparing detector' : phase === 'analyzing' ? 'Analyzing frame'
          : phase === 'watching' ? `Watching ${seconds}/30s` : phase === 'stopped' ? 'Stopped'
            : phase === 'complete' && watch ? 'Watch complete' : phase === 'complete' ? 'Analysis complete' : 'Analysis unavailable'}
        {watch && summary.frames > 0 && ` · ${summary.frames} ${summary.frames === 1 ? 'frame' : 'frames'} · peak ${summary.peak} in frame`}
      </p>}
      {error && <p role="alert" className="basis-full rounded border border-rose-400/50 bg-black/90 px-2 py-1 text-xs text-rose-200">{error}</p>}
    </div>
  </>;
}
