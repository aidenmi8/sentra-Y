'use client';

import { memo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plane, Satellite, Activity, Sun, AlertTriangle, Camera, Flame, Target,
  CloudLightning, Radiation, Tv, Anchor, Ship, Newspaper,
  Network, Share2, Radio, Cable, KeyRound, RefreshCw, Globe
} from 'lucide-react';
import type { CableLayerState } from '@/lib/cable-layer';
import type { AisOverviewState } from '@/lib/use-ais-overview';
import MaiaToggle from './MaiaToggle';

interface LayerGroup {
  label: string;
  fullLabel: string;
  color: string;
  layers: Array<{ key: string; label: string; icon: any; color: string; dataKey: string }>;
  /** Status key shown alongside the toggle; `unsourced` marks a state no feed reports. */
  legend?: Array<{ label: string; color: string; unsourced?: boolean }>;
}

interface LayerPanelProps {
  data: any;
  activeLayers: any;
  setActiveLayers: React.Dispatch<React.SetStateAction<any>>;
  isMobile?: boolean;
  theme?: 'core' | 'ghost';
  setTheme?: (theme: 'core' | 'ghost') => void;
  cableLayer: CableLayerState;
  onRetryCables: () => void;
  aisOverview: AisOverviewState;
  /** True when the provider admin surface is enabled and served over loopback. */
  adminAvailable?: boolean;
}

const getLayerGroups = (theme: 'core' | 'ghost'): LayerGroup[] => {
  const isGhost = theme === 'ghost';
  const phantomPurple = '#B388FF';
  const ghostPriv = '#CE93D8';
  const ghostGov = '#D500F9';

  const flightCom = isGhost ? phantomPurple : '#00E5FF';
  const flightPriv = isGhost ? ghostPriv : '#FFD700';
  const flightGov = isGhost ? ghostGov : '#FF9500';
  const flightMil = '#FF0000';

  return [
  {
    label: 'SUBSEA',
    fullLabel: 'SUBSEA CABLE NETWORK',
    color: '#26C6DA',
    layers: [
      { key: 'cables', label: 'Fibre-Optic Cables', icon: Cable, color: '#26C6DA', dataKey: 'submarine_cables' },
    ],
    legend: [
      { label: 'Operational', color: '#26C6DA' },
      { label: 'Under construction', color: '#F9A825' },
      { label: 'Planned', color: '#7E57C2' },
      { label: 'Not operational', color: '#D32F2F', unsourced: true },
    ],
  },
  {
    label: 'SDK',
    fullLabel: 'SENTRA MI8 SDK',
    color: '#1565C0',
    layers: [
      { key: 'sdk_ransomware', label: 'Ransomware Feed', icon: AlertTriangle, color: '#D32F2F', dataKey: 'sdk_entities' },
    ],
  },
  {
    label: 'AVIATION',
    fullLabel: 'AVIATION',
    color: flightCom,
    layers: [
      { key: 'flights', label: 'All aircraft', icon: Plane, color: flightCom, dataKey: 'commercial_flights,private_flights,private_jets,military_flights' },
      { key: 'private', label: 'Private', icon: Plane, color: flightPriv, dataKey: 'private_flights' },
      { key: 'jets', label: 'Private Jets', icon: Plane, color: flightGov, dataKey: 'private_jets' },
      { key: 'military', label: 'Military', icon: Shield, color: flightMil, dataKey: 'military_flights' },
    ],
  },
  {
    label: 'MARITIME',
    fullLabel: 'MARITIME & SPACE',
    color: '#26C6DA',
    layers: [
      { key: 'maritime', label: 'Maritime / Naval', icon: Ship, color: '#26C6DA', dataKey: 'maritime_ships,maritime_ports,maritime_chokepoints' },
      { key: 'ais_overview', label: 'Worldwide AIS Overview', icon: Globe, color: '#E3B86D', dataKey: '' },
      { key: 'satellites', label: 'Satellites', icon: Satellite, color: '#D4AF37', dataKey: 'satellites' },
    ],
  },
  {
    label: 'SURVEIL',
    fullLabel: 'SURVEILLANCE',
    color: '#7E57C2',
    layers: [
      { key: 'cctv', label: 'CCTV Cameras', icon: Camera, color: '#7E57C2', dataKey: 'cameras' },
      { key: 'live_news', label: 'Live News Feeds', icon: Tv, color: '#EC407A', dataKey: 'live_feeds' },
    ],
  },
  {
    label: 'HAZARD',
    fullLabel: 'NATURAL HAZARDS',
    color: '#F9A825',
    layers: [
      { key: 'earthquakes', label: 'Earthquakes (24h)', icon: Activity, color: '#F9A825', dataKey: 'earthquakes' },
      { key: 'fires', label: 'Active Fires', icon: Flame, color: '#E65100', dataKey: 'fires' },
      { key: 'weather', label: 'Severe Weather', icon: CloudLightning, color: '#7E57C2', dataKey: 'weather_events' },
    ],
  },
  {
    label: 'THREAT',
    fullLabel: 'THREATS & INFRA',
    color: '#D32F2F',
    layers: [
      { key: 'infrastructure', label: 'Nuclear Facilities', icon: Radiation, color: '#26A69A', dataKey: 'infrastructure' },
      { key: 'global_incidents', label: 'Global Incidents', icon: AlertTriangle, color: '#D32F2F', dataKey: 'gdelt' },
      { key: 'conflict_zones', label: 'Conflict Regions', icon: Target, color: '#E65100', dataKey: '' },
      { key: 'gps_jamming', label: 'GPS Jamming', icon: Radio, color: '#D32F2F', dataKey: 'gps_jamming' },
    ],
  },
  {
    label: 'NETWORK',
    fullLabel: 'NETWORK INTEL',
    color: '#D32F2F',
    layers: [

      { key: 'malware', label: 'Live Malware', icon: AlertTriangle, color: '#D32F2F', dataKey: 'malware_threats' },
    ],
  },
  {
    label: 'DISPLAY',
    fullLabel: 'DISPLAY',
    color: '#448AFF',
    layers: [
      { key: 'day_night', label: 'Day / Night Cycle', icon: Sun, color: '#448AFF', dataKey: '' },
    ],
  },
  ];
};

// SVG component for Shield which was missing in the imports above
function Shield(props: any) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
    </svg>
  );
}

function CableLayerStatus({ state, onRetry }: { state: CableLayerState; onRetry: () => void }) {
  const { phase, snapshot } = state;
  if (phase === 'idle') return null;

  const hasGeometry = Boolean(snapshot?.features.length);
  const label = {
    deferred: 'Cable load waiting for this tab',
    loading: snapshot ? 'Refreshing cables' : 'Loading cables',
    ready: 'Cable data loaded',
    empty: 'No cables reported',
    stale: 'Stale cable data',
    partial: 'Partial cable data',
    failed: snapshot ? 'Cable refresh failed' : 'Cable load failed',
  }[phase];
  const detail = phase === 'partial' ? 'Some cable details are unavailable.'
    : (phase === 'stale' || phase === 'failed') && hasGeometry ? 'Last available cables are still on the map.'
      : undefined;
  const action = phase === 'ready' || (phase === 'loading' && snapshot) ? 'Refresh cables' : 'Retry cables';
  const busy = phase === 'loading' || phase === 'deferred';
  const color = phase === 'failed' ? 'text-[var(--alert-red)]'
    : phase === 'stale' || phase === 'partial' ? 'text-[var(--gold-primary)]'
      : 'text-[var(--text-secondary)]';

  return (
    <div className="mt-2 flex items-start justify-between gap-2 border-t border-white/10 pt-2">
      <div role="status" aria-label="Subsea cable feed" className="min-w-0 text-xs leading-snug">
        <span className={`font-mono ${color}`}>{label}</span>
        {detail && <p className="mt-1 text-[var(--text-secondary)]">{detail}</p>}
        {(phase === 'stale' || phase === 'failed') && snapshot && (
          <time dateTime={snapshot.timestamp} className="mt-1 block text-[10px] text-[var(--text-secondary)]">
            {new Date(snapshot.timestamp).toISOString().slice(0, 16).replace('T', ' ')} UTC
          </time>
        )}
      </div>
      <button
        type="button"
        title={action}
        aria-label={action}
        aria-disabled={busy}
        onClick={busy ? undefined : onRetry}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-white/15 text-[var(--cyan-primary)] hover:bg-white/10 aria-disabled:opacity-40"
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

function LayerPanel({ data, activeLayers, setActiveLayers, isMobile, theme = 'core', setTheme, adminAvailable = false, cableLayer, onRetryCables, aisOverview }: LayerPanelProps) {
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  const [subseaPinned, setSubseaPinned] = useState(false);
  const cableStatus = activeLayers.cables ? <CableLayerStatus state={cableLayer} onRetry={onRetryCables} /> : null;
  const capturedAt = aisOverview.snapshot?.capturedAt;
  const overviewStatus = activeLayers.ais_overview && (
    <div role="status" className="px-2 py-1 text-[10px] font-mono text-white/60">
      {capturedAt !== undefined ? (
        <>{aisOverview.status === 'stale' ? 'Older snapshot' : 'Snapshot'}: {new Date(capturedAt).toLocaleString()}</>
      ) : aisOverview.status === 'failed' ? 'Worldwide AIS unavailable' : 'Loading worldwide AIS'}
    </div>
  );

  const LAYER_GROUPS = getLayerGroups(theme);
  const ALL_LAYERS = LAYER_GROUPS.flatMap(g => g.layers);

  const toggle = (key: string) => setActiveLayers((prev: any) => ({ ...prev, [key]: !prev[key] }));

  const getCount = (dk: string): number | null => {
    if (!dk) return null;
    let total = 0;
    let found = false;
    for (const k of dk.split(',')) {
      if (data[k] && Array.isArray(data[k])) {
        total += data[k].length;
        found = true;
      }
    }
    return found ? total : null;
  };

  if (isMobile) {
    return (
      <div className="flex flex-col gap-4 py-2">
        {LAYER_GROUPS.map((group) => (
          <div key={group.label} className="flex flex-col gap-2">
            <div
              className="text-[10px] font-bold font-mono tracking-widest border-b border-white/10 pb-1"
              style={{ color: group.color }}
            >
              {group.fullLabel}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {group.label === 'NETWORK' && <MaiaToggle />}
              {group.layers.map((layer) => {
                const isLayerActive = activeLayers[layer.key];
                const count = layer.key === 'ais_overview' ? aisOverview.snapshot?.ships.length ?? null : getCount(layer.dataKey);

                return (
                  <button
                    key={layer.key}
                    aria-pressed={layer.key === 'cables' || layer.key === 'ais_overview' ? isLayerActive : undefined}
                    onClick={() => {
                      if (layer.key === 'sdk_ransomware') {
                        alert('Ransomware Feed - Coming Soon');
                      } else {
                        toggle(layer.key);
                      }
                    }}
                    className={`flex items-center gap-2 px-2 py-2 rounded border transition-colors ${
                      isLayerActive
                        ? 'bg-white/10 border-white/20'
                        : 'bg-transparent border-white/5 hover:border-white/10'
                    }`}
                  >
                    <div
                      className={`w-2 h-2 rounded-full border flex-shrink-0 transition-all ${
                        isLayerActive ? 'bg-current border-current scale-100' : 'bg-transparent border-white/30 scale-75'
                      }`}
                      style={{ color: isLayerActive ? layer.color : 'inherit', boxShadow: isLayerActive ? `0 0 8px ${layer.color}` : 'none' }}
                    />
                    <span className={`text-[9px] font-mono uppercase tracking-wider flex-1 text-left ${isLayerActive ? 'text-white' : 'text-white/60'}`}>
                      {layer.label}
                    </span>
                    {count !== null && (
                      <span className="text-[8px] font-mono tabular-nums opacity-60">
                        {count.toLocaleString()}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {group.label === 'SUBSEA' && cableStatus}
            {group.label === 'MARITIME' && overviewStatus}
            {group.legend && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 px-1">
                {group.legend.map((entry) => (
                  <div key={entry.label} className="flex items-center gap-1.5">
                    <span
                      className="w-3 h-[2px] flex-shrink-0 rounded-full"
                      style={{ backgroundColor: entry.color, opacity: entry.unsourced ? 0.35 : 1 }}
                    />
                    <span
                      className="text-[8px] font-mono uppercase tracking-wider"
                      style={{ color: entry.unsourced ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.7)' }}
                    >
                      {entry.label}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}

        {/* MOBILE THEME TOGGLE */}
        {setTheme && (
          <div className="flex items-center justify-between mt-4 pt-4 border-t border-[var(--border-primary)] px-2">
            <div className="text-[10px] font-bold font-mono tracking-widest text-[var(--text-secondary)]">
              GHOST MODE
            </div>
            <button
              onClick={() => setTheme(theme === 'core' ? 'ghost' : 'core')}
              className="relative w-12 h-6 rounded-full transition-all duration-500 ease-in-out border flex items-center px-0.5 cursor-pointer hover:shadow-lg"
              style={{
                backgroundColor: theme === 'ghost' ? 'rgba(179, 136, 255, 0.15)' : 'rgba(0,0,0,0.4)',
                borderColor: theme === 'ghost' ? 'rgba(179, 136, 255, 0.5)' : 'rgba(255,255,255,0.1)',
                boxShadow: theme === 'ghost' ? '0 0 15px rgba(179, 136, 255, 0.3), inset 0 0 8px rgba(179, 136, 255, 0.2)' : 'inset 0 0 5px rgba(0,0,0,0.5)'
              }}
            >
              <motion.div
                layout
                className="w-4 h-4 rounded-full"
                style={{
                  backgroundColor: theme === 'ghost' ? '#B388FF' : 'rgba(255,255,255,0.4)',
                  boxShadow: theme === 'ghost' ? '0 0 10px #B388FF' : 'none'
                }}
                animate={{ x: theme === 'ghost' ? 24 : 0 }}
                transition={{ type: 'spring', stiffness: 500, damping: 30 }}
              />
            </button>
          </div>
        )}

        {/* The desktop KEYS link lives in the top status bar, which is hidden
            below 768px — this is the mobile route to the same page. */}
        {adminAvailable && (
          <a
            href="/admin/providers"
            className="flex items-center justify-between mt-2 pt-4 border-t border-[var(--border-primary)] px-2 pb-2"
          >
            <span className="text-[10px] font-bold font-mono tracking-widest text-[var(--text-secondary)]">
              PROVIDER KEYS
            </span>
            <KeyRound className="w-4 h-4 text-[var(--gold-primary)]" />
          </a>
        )}

      </div>
    );
  }

  return (
    <motion.div
      initial={{ x: -100, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ type: 'spring', damping: 25, stiffness: 200 }}
      className="absolute top-0 left-0 h-full w-[80px] border-r border-[var(--border-primary)] flex flex-col pt-32 pb-8 pointer-events-auto bg-[var(--bg-panel)] backdrop-blur-[24px] saturate-150"
      style={{ zIndex: 'var(--z-rail)', boxShadow: '4px 0 24px rgba(0,0,0,0.5)' }}
    >

      <div className="flex-1 flex flex-col gap-8 px-2">
        {LAYER_GROUPS.map((group) => {
          const groupActiveCount = group.layers.filter(l => activeLayers[l.key]).length;
          const isActive = groupActiveCount > 0;
          const isSubsea = group.label === 'SUBSEA';
          const flyoutOpen = hoveredGroup === group.label || (isSubsea && subseaPinned);
          const GroupLabel = isSubsea ? 'button' : 'div';

          return (
            <div
              key={group.label}
              className="relative flex justify-center items-center"
              onMouseEnter={() => {
                setHoveredGroup(group.label);
                if (!isSubsea) setSubseaPinned(false);
              }}
              onMouseLeave={() => setHoveredGroup(null)}
              onBlur={isSubsea ? (event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setSubseaPinned(false);
              } : undefined}
            >
              {/* The Vertical Label */}
              <GroupLabel
                type={isSubsea ? 'button' : undefined}
                aria-expanded={isSubsea ? flyoutOpen : undefined}
                onClick={isSubsea ? () => setSubseaPinned((pinned) => !pinned) : undefined}
                className={`text-[10px] font-mono font-bold cursor-pointer select-none transition-all duration-300 flex items-center justify-center`}
                style={{
                  writingMode: 'horizontal-tb',
                  color: isActive ? group.color : 'rgba(255, 255, 255, 0.4)',
                  textShadow: isActive ? `0 0 10px ${group.color}80` : 'none',
                  letterSpacing: '0.1em',
                  opacity: isActive || flyoutOpen ? 1 : 0.5,
                }}
              >
                {/* Active Indicator dot */}
                {isActive && (
                  <div
                    className="absolute -left-1 w-1 h-1 rounded-full animate-pulse"
                    style={{ backgroundColor: group.color, boxShadow: `0 0 8px ${group.color}` }}
                  />
                )}
                {group.label}
              </GroupLabel>

              {/* Slide-out Menu */}
              <AnimatePresence>
                {flyoutOpen && (
                  <motion.div
                    initial={{ opacity: 0, x: -10, filter: 'blur(4px)' }}
                    animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                    exit={{ opacity: 0, x: -5, filter: 'blur(2px)' }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className={`absolute bg-black/80 backdrop-blur-md border border-white/10 rounded-lg p-3 shadow-2xl z-50 pointer-events-auto ${isSubsea ? 'left-full top-0 w-[240px]' : 'left-[70px] top-1/2 -translate-y-1/2 min-w-[240px]'}`}
                    style={{
                      boxShadow: `0 0 30px ${group.color}15, inset 0 0 20px ${group.color}05`
                    }}
                  >
                    <div className="text-[11px] font-bold font-mono mb-3 tracking-widest border-b border-white/10 pb-2" style={{ color: group.color }}>
                      {group.fullLabel}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {group.label === 'NETWORK' && <MaiaToggle />}
                      {group.layers.map((layer) => {
                        const isLayerActive = activeLayers[layer.key];
                        const count = layer.key === 'ais_overview' ? aisOverview.snapshot?.ships.length ?? null : getCount(layer.dataKey);
                        const Icon = layer.icon || Shield;

                        return (
                          <button
                            key={layer.key}
                            aria-pressed={layer.key === 'cables' || layer.key === 'ais_overview' ? isLayerActive : undefined}
                            onClick={() => {
                              if (layer.key === 'sdk_ransomware') {
                                alert('Ransomware Feed - Coming Soon');
                              } else {
                                toggle(layer.key);
                              }
                            }}
                            className="w-full flex items-center gap-3 px-2 py-1.5 rounded bg-transparent hover:bg-white/5 transition-colors group"
                          >
                            <div
                              className={`w-2 h-2 rounded-full border flex-shrink-0 transition-all duration-300 ${isLayerActive ? 'bg-current border-current scale-100' : 'bg-transparent border-white/30 scale-75'}`}
                              style={{ color: isLayerActive ? layer.color : 'inherit', boxShadow: isLayerActive ? `0 0 8px ${layer.color}` : 'none' }}
                            />
                            <span className={`text-[11px] font-mono uppercase tracking-wider flex-1 text-left transition-colors duration-200 ${isLayerActive ? 'text-white' : 'text-white/50 group-hover:text-white/80'}`}>
                              {layer.label}
                            </span>
                            {count !== null && (
                              <span className="text-[9px] font-mono tabular-nums opacity-60">
                                {count.toLocaleString()}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    {isSubsea && cableStatus}
                    {group.label === 'MARITIME' && overviewStatus}
                    {group.legend && (
                      <div className="mt-3 pt-2 border-t border-white/10 flex flex-col gap-1">
                        {group.legend.map((entry) => (
                          <div key={entry.label} className="flex items-center gap-2">
                            <span
                              className="w-3 h-[2px] flex-shrink-0 rounded-full"
                              style={{ backgroundColor: entry.color, opacity: entry.unsourced ? 0.35 : 1 }}
                            />
                            <span
                              className="text-[9px] font-mono uppercase tracking-wider"
                              style={{ color: entry.unsourced ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.7)' }}
                            >
                              {entry.label}
                            </span>
                            {entry.unsourced && (
                              <span className="text-[8px] font-mono text-white/30 tracking-wider">NO OPEN FEED</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      {/* DESKTOP THEME TOGGLE */}
      {setTheme && (
        <div className="mt-auto px-2 pt-6 pb-2 border-t border-[var(--border-primary)] flex flex-col items-center gap-3 relative z-50">
          <div className="text-[9px] font-mono tracking-[0.25em] text-[var(--text-secondary)]">GHOST PROTOCOL</div>
          <button
            onClick={() => setTheme(theme === 'core' ? 'ghost' : 'core')}
            className="relative w-14 h-7 rounded-full transition-all duration-500 ease-in-out border flex items-center px-1 cursor-pointer hover:shadow-lg"
            style={{
              backgroundColor: theme === 'ghost' ? 'rgba(179, 136, 255, 0.15)' : 'rgba(0,0,0,0.4)',
              borderColor: theme === 'ghost' ? 'rgba(179, 136, 255, 0.5)' : 'rgba(255,255,255,0.1)',
              boxShadow: theme === 'ghost' ? '0 0 15px rgba(179, 136, 255, 0.3), inset 0 0 8px rgba(179, 136, 255, 0.2)' : 'inset 0 0 5px rgba(0,0,0,0.5)'
            }}
          >
            <motion.div
              layout
              className="w-5 h-5 rounded-full"
              style={{
                backgroundColor: theme === 'ghost' ? '#B388FF' : 'rgba(255,255,255,0.4)',
                boxShadow: theme === 'ghost' ? '0 0 10px #B388FF' : 'none'
              }}
              animate={{ x: theme === 'ghost' ? 28 : 0 }}
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
            />
          </button>
        </div>
      )}

    </motion.div>
  );
}

export default memo(LayerPanel);
