import type { LayerSpecification, StyleSpecification, VectorSourceSpecification } from 'maplibre-gl';

const ocean = '#101a29';
const land = '#1b3443';
const grid = {
  type: 'MultiLineString' as const,
  coordinates: [
    ...Array.from({ length: 11 }, (_, i) => Array.from({ length: 33 }, (_, j) => [(i - 5) * 30, j * 5 - 80])),
    ...[-60, -30, 0, 30, 60].map(lat => Array.from({ length: 73 }, (_, i) => [i * 5 - 180, lat])),
  ],
};

export function createBasemapStyle(projection: 'globe' | 'mercator'): StyleSpecification {
  return {
    version: 8,
    projection: { type: projection },
    sources: {
      // Natural Earth 1:110m land, v5.1.2 (public domain).
      'basemap-land': { type: 'geojson', data: '/world-land.geojson', maxzoom: 6 },
      'basemap-grid': { type: 'geojson', data: grid, maxzoom: 4 },
    },
    layers: [
      { id: 'basemap-ocean', type: 'background', paint: { 'background-color': ocean } },
      { id: 'basemap-land', type: 'fill', source: 'basemap-land', paint: { 'fill-color': land } },
      { id: 'basemap-coast', type: 'line', source: 'basemap-land', paint: { 'line-color': '#527384', 'line-opacity': 0.85, 'line-width': 1 } },
      { id: 'basemap-grid', type: 'line', source: 'basemap-grid', maxzoom: 5,
        paint: { 'line-color': '#648da3', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 1.5, 0.18, 5, 0], 'line-width': 0.75 } },
    ],
  };
}

export const STREET_MIN_ZOOM = 4;
export const STREET_SOURCE = 'basemap-streets';
export const streetSource: VectorSourceSpecification = { type: 'vector', url: 'https://tiles.openfreemap.org/planet' };
export const streetLayers: LayerSpecification[] = [
  { id: 'basemap-detail-water', type: 'fill', source: STREET_SOURCE, 'source-layer': 'water', minzoom: STREET_MIN_ZOOM,
    paint: { 'fill-color': ocean } },
  { id: 'basemap-detail-boundaries', type: 'line', source: STREET_SOURCE, 'source-layer': 'boundary', minzoom: STREET_MIN_ZOOM,
    filter: ['<=', ['get', 'admin_level'], 4], paint: { 'line-color': '#69818d', 'line-width': 0.8, 'line-opacity': 0.65 } },
  { id: 'basemap-detail-roads', type: 'line', source: STREET_SOURCE, 'source-layer': 'transportation', minzoom: STREET_MIN_ZOOM,
    paint: { 'line-color': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], '#887852', '#495764'],
      'line-width': ['interpolate', ['linear'], ['zoom'], STREET_MIN_ZOOM, 0.35, 12, 1.1, 16, 2] } },
  { id: 'basemap-detail-places', type: 'symbol', source: STREET_SOURCE, 'source-layer': 'place', minzoom: STREET_MIN_ZOOM,
    layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-size': 11, 'text-font': ['sans-serif'] },
    paint: { 'text-color': '#a6b8c0', 'text-halo-color': ocean, 'text-halo-width': 1 } },
];
