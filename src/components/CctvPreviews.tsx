'use client';

import { useEffect, useState, type RefObject } from 'react';
import { Camera } from 'lucide-react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { CCTV_PREVIEW_MIN_ZOOM, placeCameras, snapshotInterval, snapshotRevision,
  type PlacedCamera, type PreviewCamera, type PreviewCandidate } from '@/lib/cameras/previews';

type Props = {
  mapRef: RefObject<MapLibreMap | null>;
  cameras: PreviewCamera[];
  viewerOpen: boolean;
  onOpen: (camera: PreviewCamera, group: PreviewCamera[]) => void;
};

function CameraTile({ tile, open }: { tile: PlacedCamera; open: () => void }) {
  const { camera, url, rect } = tile;
  const [src, setSrc] = useState(() => snapshotRevision(url, camera.refresh_ms));
  const [loaded, setLoaded] = useState('');
  const [failed, setFailed] = useState('');
  useEffect(() => {
    const refresh = () => { if (!document.hidden) setSrc(snapshotRevision(url, camera.refresh_ms)); };
    const timer = setInterval(refresh, snapshotInterval(camera.refresh_ms));
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [url, camera.refresh_ms]);

  return <button type="button" aria-label={`Open camera: ${camera.name}`} title={camera.name} onClick={open}
    data-cctv-preview={camera.id}
    className="pointer-events-auto absolute flex flex-col overflow-hidden rounded-sm border border-cyan-400/50 bg-[#0b1117] text-left text-white shadow-lg hover:border-cyan-200 focus-visible:outline-2 focus-visible:outline-cyan-200"
    style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
    <span className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/60">
      {/* Third-party stills are requested directly; do not transform them or open video here. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" referrerPolicy="no-referrer" decoding="async"
        className={`absolute inset-0 h-full w-full object-cover ${loaded !== src ? 'opacity-0' : ''}`}
        onLoad={() => setLoaded(src)} onError={() => { setFailed(src); setLoaded(''); }} />
      {loaded !== src && <span className="flex flex-col items-center gap-1 px-1 text-center text-[10px] leading-tight text-white/65">
        <Camera className="h-4 w-4" />{failed === src ? 'Snapshot unavailable' : 'Loading snapshot'}
      </span>}
    </span>
    <span className="block h-[22px] shrink-0 truncate border-t border-cyan-400/25 px-1.5 py-1 text-[10px] leading-3">{camera.name}</span>
  </button>;
}

export default function CctvPreviews({ mapRef, cameras, viewerOpen, onOpen }: Props) {
  const [tiles, setTiles] = useState<PlacedCamera[]>([]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const zoom = map.getZoom();
        if (zoom < CCTV_PREVIEW_MIN_ZOOM || map.isMoving()) { setTiles([]); return; }
        const { clientWidth: width, clientHeight: height } = map.getContainer();
        const bounds = map.getBounds();
        const center = map.getCenter().lng;
        const candidates: PreviewCandidate[] = [];
        for (const camera of cameras) {
          if (typeof camera.id !== 'string' || !Number.isFinite(camera.lat) || !Number.isFinite(camera.lng)
            || !bounds.contains([camera.lng, camera.lat])) continue;
          const lng = camera.lng + 360 * Math.round((center - camera.lng) / 360);
          const { x, y } = map.project([lng, camera.lat]);
          candidates.push({ camera, x, y });
        }
        const mobile = width < 768 || (height < 500 && width < 1024);
        setTiles(placeCameras(candidates, { zoom, width, height, mobile, viewerOpen }));
      });
    };
    const moving = () => {
      cancelAnimationFrame(frame);
      setTiles([]);
    };
    update();
    const subscriptions = [map.on('movestart', moving), map.on('moveend', update), map.on('resize', update)];
    return () => {
      cancelAnimationFrame(frame);
      subscriptions.forEach(subscription => subscription.unsubscribe());
    };
  }, [cameras, mapRef, viewerOpen]);

  if (!tiles.length) return null;
  const group = tiles.map(tile => tile.camera);
  return <div aria-label="Map camera previews" role="group" className="pointer-events-none absolute inset-0 z-[1] overflow-hidden">
    {tiles.map(tile => <CameraTile key={`${tile.camera.id}:${tile.url}:${tile.camera.refresh_ms}`}
      tile={tile} open={() => onOpen(tile.camera, group)} />)}
  </div>;
}
