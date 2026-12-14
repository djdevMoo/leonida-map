/**
 * The MapLibre map: base map tiles (PMTiles), pins as one clustered GeoJSON source drawn with circle and
 * symbol layers (never DOM markers), selection halo and district outline. Pin images load on demand.
 */
import {
  LngLatBounds,
  Map as MlMap,
  Popup,
  addProtocol,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapLayerMouseEvent,
} from 'maplibre-gl';
import type { Feature, Point } from 'geojson';
import cssUrl from 'maplibre-gl/dist/maplibre-gl.css?url';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import { tileUrls } from './tiles.ts';
import type { District } from '../../shared/geo.ts';
import { NO_ICON, PinFlag } from '../../shared/pins.ts';
import { TILE_BOUNDS, fromLngLat, toAppZoom, toLngLat, toMapZoom } from '../../shared/projection.ts';
import { categories, categoryByKey, type Data } from './data.ts';
import type { Plan, Stop } from './routing.ts';
import type { View } from './state.ts';

/** Clusters up to this app zoom; single points (dots) after it; pin icons from PIN_ZOOM. */
const CLUSTER_UNTIL = 1;
const PIN_ZOOM = 3.4;
const ICON_W = 56;
const ICON_H = 64;
/** Pin icons are 56×64 px drawn at half size; the round head sits about 18 css px above the tip. */
const HEAD_OFFSET: [number, number] = [0, -18];

export type MapStyle = 'night' | 'day';

export interface MapEvents {
  onPin(i: number): void;
  /** One of the user's own pins. */
  onMyPin(id: string): void;
  onBackground(x: number, y: number): void;
  onMove(view: View): void;
}

function injectCss() {
  if (document.querySelector('link[data-maplibre]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = cssUrl;
  link.dataset.maplibre = '';
  document.head.append(link);
}

const lngLat = (x: number, y: number) => toLngLat(x, y);

function boundsOf(points: [number, number][], pad = 0): LngLatBounds {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return new LngLatBounds(lngLat(x0 - pad, y1 + pad), lngLat(x1 + pad, y0 - pad));
}

// --- Images drawn on a canvas (badges, community rings, cluster counts), at 2× for sharp pins.

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function pinPath(ctx: CanvasRenderingContext2D) {
  // Teardrop: round head, tip at bottom centre, same footprint as the upstream pins.
  const cx = ICON_W / 2;
  const r = 22;
  const cy = r + 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * 0.8, Math.PI * 2.2);
  ctx.quadraticCurveTo(cx + r * 0.55, cy + r * 1.05, cx, ICON_H - 2);
  ctx.quadraticCurveTo(
    cx - r * 0.55,
    cy + r * 1.05,
    cx - r * Math.cos(Math.PI * 0.2),
    cy + r * Math.sin(Math.PI * 0.2),
  );
  ctx.closePath();
}

function drawBadge(kind: string): ImageData {
  const cat = categoryByKey.get(kind);
  const [, ctx] = canvas(ICON_W, ICON_H);
  pinPath(ctx);
  ctx.fillStyle = cat?.colour ?? '#8b93a7';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#0b0e14';
  ctx.stroke();
  ctx.font = '26px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cat?.icon ?? '•', ICON_W / 2, 26);
  return ctx.getImageData(0, 0, ICON_W, ICON_H);
}

/** Dashed ring around the pin head: marks unconfirmed (community) entries. */
function addRing(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.beginPath();
  ctx.arc(ICON_W / 2, 25, 25.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Chevron drawn along the route line, pointing the way (symbols on a line face along it, to the right). */
function drawArrow(): ImageData {
  const [, ctx] = canvas(28, 28);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(10, 7);
  ctx.lineTo(18, 14);
  ctx.lineTo(10, 21);
  ctx.lineWidth = 7;
  ctx.strokeStyle = 'rgba(11,14,20,0.55)';
  ctx.stroke();
  ctx.lineWidth = 3.6;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  return ctx.getImageData(0, 0, 28, 28);
}

/** The user's own pins: a gold teardrop with a white star, unlike any upstream icon. */
function drawMyPin(): ImageData {
  const [, ctx] = canvas(48, 60);
  ctx.beginPath();
  ctx.moveTo(24, 58);
  ctx.bezierCurveTo(20, 46, 4, 36, 4, 22);
  ctx.arc(24, 22, 20, Math.PI, 0);
  ctx.bezierCurveTo(44, 36, 28, 46, 24, 58);
  ctx.closePath();
  ctx.fillStyle = '#ffd166';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#1a1406';
  ctx.stroke();
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const r = k % 2 ? 5 : 11;
    const a = -Math.PI / 2 + (k * Math.PI) / 5;
    ctx.lineTo(24 + r * Math.cos(a), 22 + r * Math.sin(a));
  }
  ctx.closePath();
  ctx.fillStyle = '#1a1406';
  ctx.fill();
  return ctx.getImageData(0, 0, 48, 60);
}

/** Numbered stop marker; the last stop gets a flag colour. */
function drawStop(label: string, last: boolean): ImageData {
  const [, ctx] = canvas(56, 56);
  ctx.beginPath();
  ctx.arc(28, 28, 22, 0, Math.PI * 2);
  ctx.fillStyle = last ? '#ff6fae' : '#7c5cff';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '700 24px system-ui,-apple-system,"Segoe UI",sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 28, 29.5);
  return ctx.getImageData(0, 0, 56, 56);
}

function drawCluster(count: number): ImageData {
  const r = count < 50 ? 17 : count < 300 ? 21 : count < 1000 ? 25 : 29;
  const size = (r + 3) * 2 * 2;
  const [, ctx] = canvas(size, size);
  ctx.scale(2, 2);
  const c = size / 4;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,24,36,0.88)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,111,174,0.9)';
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '600 12px system-ui,-apple-system,"Segoe UI",sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count), c, c + 0.5);
  return ctx.getImageData(0, 0, size, size);
}

async function loadIcon(slug: string): Promise<HTMLImageElement> {
  const img = new Image(ICON_W, ICON_H);
  img.src = `/icons/pins/${slug}.webp`;
  await img.decode();
  return img;
}

export class LeonidaMap {
  readonly map: MlMap;
  private ready: Promise<void>;
  private features: Feature<Point>[] = [];
  private popup: Popup | null = null;
  private style: MapStyle;
  private data: Data;
  private events: MapEvents;

  constructor(
    container: HTMLElement,
    data: Data,
    events: MapEvents,
    opts: {
      style: MapStyle;
      view: View | null;
      bounds?: [number, number][];
      padding: () => { left: number; bottom: number };
    },
  ) {
    this.data = data;
    this.events = events;
    injectCss();
    setWorkerUrl(workerUrl);
    const protocol = new Protocol();
    addProtocol('pmtiles', protocol.tile);
    this.style = opts.style;

    const tileUrl = tileUrls(protocol);
    const tiles = (style: MapStyle) => tileUrl[style];
    const pad = 0.3;
    const w = TILE_BOUNDS.maxX - TILE_BOUNDS.minX;
    const h = TILE_BOUNDS.maxY - TILE_BOUNDS.minY;
    const maxBounds = new LngLatBounds(
      lngLat(TILE_BOUNDS.minX - w * pad, TILE_BOUNDS.maxY + h * pad),
      lngLat(TILE_BOUNDS.maxX + w * pad, TILE_BOUNDS.minY - h * pad),
    );
    const start = opts.view
      ? { center: lngLat(opts.view.x, opts.view.y), zoom: toMapZoom(opts.view.zoom) }
      : {
          bounds: boundsOf(
            opts.bounds ?? [
              [250, 230],
              [640, 740],
            ],
            opts.bounds ? 6 : 0,
          ),
        };

    this.map = new MlMap({
      container,
      style: {
        version: 8,
        sources: {
          night: { type: 'raster', url: tiles('night'), tileSize: 512 },
          day: { type: 'raster', url: tiles('day'), tileSize: 512 },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#0b1220' } },
          {
            id: 'base-night',
            type: 'raster',
            source: 'night',
            layout: { visibility: opts.style === 'night' ? 'visible' : 'none' },
          },
          {
            id: 'base-day',
            type: 'raster',
            source: 'day',
            layout: { visibility: opts.style === 'day' ? 'visible' : 'none' },
          },
        ],
      },
      ...start,
      fitBoundsOptions: { padding: { top: 24, right: 24, ...this.paddingFor(opts.padding()) } },
      minZoom: toMapZoom(-1.5),
      maxZoom: toMapZoom(7),
      maxBounds,
      maxPitch: 0,
      renderWorldCopies: false,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      fadeDuration: 150,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();
    this.map.setMissingStyleImageResolver((id) => this.provideImage(id));
    this.ready = new Promise((resolve) => this.map.once('load', () => resolve()));
    void this.ready.then(() => this.setup());
  }

  private paddingFor(p: { left: number; bottom: number }) {
    return { left: 24 + p.left, bottom: 24 + p.bottom };
  }

  whenReady(): Promise<void> {
    return this.ready;
  }

  private setup() {
    const { pins } = this.data;
    const groupOrder = new Map(categories.groups.map((g, i) => [g, i]));
    for (let i = 0; i < pins.meta.count; i++) {
      const kind = pins.meta.kinds[pins.kind[i]!]!;
      const cat = categoryByKey.get(kind);
      const community = (pins.flags[i]! & PinFlag.community) !== 0;
      const icon = pins.icon[i] === NO_ICON ? null : pins.meta.icons[pins.icon[i]!]!;
      const img = icon ? `${community ? 'pinc' : 'pin'}:${icon}` : `${community ? 'badgec' : 'badge'}:${kind}`;
      this.features.push({
        type: 'Feature',
        id: i,
        geometry: { type: 'Point', coordinates: lngLat(this.data.x[i]!, this.data.y[i]!) },
        properties: {
          img,
          col: cat?.colour ?? '#8b93a7',
          c: community ? 1 : 0,
          g: groupOrder.get(cat?.group ?? 'Other') ?? 9,
        },
      });
    }

    const m = this.map;
    m.addSource('pins', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      cluster: true,
      clusterMaxZoom: toMapZoom(CLUSTER_UNTIL),
      clusterRadius: 44,
      maxzoom: toMapZoom(7),
    });
    m.addSource('sel', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('district', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('route-stops', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('my-pins', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

    const found: ExpressionSpecification = ['boolean', ['feature-state', 'found'], false];
    m.addLayer({
      id: 'district-fill',
      type: 'fill',
      source: 'district',
      paint: { 'fill-color': '#ff6fae', 'fill-opacity': 0.06 },
    });
    m.addLayer({
      id: 'district-line',
      type: 'line',
      source: 'district',
      paint: { 'line-color': '#ff6fae', 'line-width': 2, 'line-opacity': 0.85, 'line-dasharray': [2, 1.5] },
    });
    // Route: under the pins, over the base map. Road legs get a casing and arrows; walks are dashed.
    const road: ExpressionSpecification = ['==', ['get', 'k'], 'road'];
    const width = (base: number): ExpressionSpecification => [
      'interpolate',
      ['linear'],
      ['zoom'],
      toMapZoom(0),
      base * 0.6,
      toMapZoom(4),
      base,
      toMapZoom(6),
      base * 1.6,
    ];
    m.addLayer({
      id: 'route-casing',
      type: 'line',
      source: 'route',
      filter: road,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#0b0e14', 'line-width': width(9), 'line-opacity': 0.85 },
    });
    m.addLayer({
      id: 'route-line',
      type: 'line',
      source: 'route',
      filter: road,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#4fd1ff', 'line-width': width(5) },
    });
    m.addLayer({
      id: 'route-walk',
      type: 'line',
      source: 'route',
      filter: ['==', ['get', 'k'], 'walk'],
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': width(3.5), 'line-dasharray': [0.1, 2] },
    });
    m.addLayer({
      id: 'route-arrows',
      type: 'symbol',
      source: 'route',
      filter: road,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 90,
        'icon-image': 'route-arrow',
        'icon-size': 0.9,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-rotation-alignment': 'map',
      },
    });
    m.addLayer({
      id: 'clusters',
      type: 'symbol',
      source: 'pins',
      filter: ['has', 'point_count'],
      layout: {
        'icon-image': ['concat', 'cl:', ['get', 'point_count']],
        'icon-allow-overlap': true,
        'symbol-sort-key': ['-', 0, ['get', 'point_count']],
      },
    });
    m.addLayer({
      id: 'dots',
      type: 'circle',
      source: 'pins',
      maxzoom: toMapZoom(PIN_ZOOM),
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], toMapZoom(1), 3.2, toMapZoom(PIN_ZOOM), 5],
        'circle-color': ['get', 'col'],
        'circle-opacity': ['case', ['==', ['get', 'c'], 1], 0, ['case', found, 0.3, 0.95]],
        'circle-stroke-width': ['case', ['==', ['get', 'c'], 1], 1.6, 0.8],
        'circle-stroke-color': ['case', ['==', ['get', 'c'], 1], ['get', 'col'], '#0b0e14'],
        'circle-stroke-opacity': ['case', found, 0.35, 1],
      },
    });
    m.addLayer({
      id: 'pins',
      type: 'symbol',
      source: 'pins',
      minzoom: toMapZoom(PIN_ZOOM),
      filter: ['!', ['has', 'point_count']],
      layout: {
        'icon-image': ['get', 'img'],
        'icon-anchor': 'bottom',
        'icon-size': ['interpolate', ['linear'], ['zoom'], toMapZoom(PIN_ZOOM), 0.8, toMapZoom(5), 1],
        'icon-padding': 0,
        'symbol-sort-key': ['get', 'g'],
      },
      paint: { 'icon-opacity': ['case', found, 0.35, 1] },
    });
    m.addLayer({
      id: 'sel-halo',
      type: 'circle',
      source: 'sel',
      paint: {
        'circle-radius': ['step', ['zoom'], 9, toMapZoom(PIN_ZOOM), 20],
        'circle-translate': ['step', ['zoom'], ['literal', [0, 0]], toMapZoom(PIN_ZOOM), ['literal', HEAD_OFFSET]],
        'circle-color': '#ffffff',
        'circle-opacity': 0.12,
        'circle-stroke-width': 2.5,
        'circle-stroke-color': '#ffffff',
      },
    });

    m.addLayer({
      id: 'my-pins',
      type: 'symbol',
      source: 'my-pins',
      layout: {
        'icon-image': 'mypin',
        'icon-anchor': 'bottom',
        'icon-size': ['interpolate', ['linear'], ['zoom'], toMapZoom(0), 0.55, toMapZoom(4), 0.8],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
    m.on('click', 'my-pins', (e: MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) this.events.onMyPin(id);
    });
    m.on('mouseenter', 'my-pins', () => (m.getCanvas().style.cursor = 'pointer'));
    m.on('mouseleave', 'my-pins', () => (m.getCanvas().style.cursor = ''));

    m.addLayer({
      id: 'route-stops',
      type: 'symbol',
      source: 'route-stops',
      layout: {
        'icon-image': ['get', 'img'],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'symbol-sort-key': ['get', 'n'],
      },
    });

    for (const layer of ['pins', 'dots']) {
      m.on('click', layer, (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (f && typeof f.id === 'number') this.events.onPin(f.id);
      });
      m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'));
      m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''));
    }
    m.on('click', 'clusters', async (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      const id = f?.properties?.cluster_id as number | undefined;
      if (id === undefined || !f) return;
      const zoom = await (m.getSource('pins') as GeoJSONSource).getClusterExpansionZoom(id);
      m.easeTo({ center: (f.geometry as Point).coordinates as [number, number], zoom: zoom + 0.2 });
    });
    m.on('mouseenter', 'clusters', () => (m.getCanvas().style.cursor = 'pointer'));
    m.on('mouseleave', 'clusters', () => (m.getCanvas().style.cursor = ''));
    m.on('click', (e) => {
      const hit = m.queryRenderedFeatures(e.point, { layers: ['pins', 'dots', 'clusters', 'my-pins'] });
      if (hit.length) return;
      const { x, y } = fromLngLat(e.lngLat.lng, e.lngLat.lat);
      this.events.onBackground(x, y);
    });
    m.on('moveend', () => this.events.onMove(this.view()));
  }

  /** Images are requested by id the first time a layer needs them (MapLibre waits for the promise). */
  private async provideImage(id: string): Promise<void> {
    const m = this.map;
    if (m.hasImage(id)) return;
    const [kind, arg] = id.split(/:(.*)/s) as [string, string];
    let image: ImageData;
    if (kind === 'cl') {
      image = drawCluster(Number(arg));
    } else if (kind === 'mypin') {
      image = drawMyPin();
    } else if (kind === 'route-arrow') {
      image = drawArrow();
    } else if (kind === 'stop' || kind === 'stopz') {
      image = drawStop(arg, kind === 'stopz');
    } else if (kind === 'badge' || kind === 'badgec' || kind === 'pin' || kind === 'pinc') {
      const [, ctx] = canvas(ICON_W, ICON_H);
      if (kind.startsWith('pin')) {
        try {
          ctx.drawImage(await loadIcon(arg), 0, 0, ICON_W, ICON_H);
        } catch {
          ctx.putImageData(drawBadge('other'), 0, 0);
        }
      } else ctx.putImageData(drawBadge(arg), 0, 0);
      if (kind.endsWith('c')) addRing(ctx);
      image = ctx.getImageData(0, 0, ICON_W, ICON_H);
    } else return;
    if (!m.hasImage(id)) m.addImage(id, image, { pixelRatio: 2 });
  }

  /** Show only these pins. Clustering needs the source itself filtered, so this replaces its data. */
  setVisible(indexes: number[], found: ReadonlySet<number>) {
    const src = this.map.getSource('pins') as GeoJSONSource | undefined;
    if (!src) return;
    void src.setData({ type: 'FeatureCollection', features: indexes.map((i) => this.features[i]!) });
    this.map.removeFeatureState({ source: 'pins' });
    for (const i of found) this.map.setFeatureState({ source: 'pins', id: i }, { found: true });
  }

  /** Draw a planned route (or just its stops while there's only one). Null clears it. */
  setRoute(plan: Plan | null, stops: Stop[]) {
    const line = this.map.getSource('route') as GeoJSONSource | undefined;
    const pts = this.map.getSource('route-stops') as GeoJSONSource | undefined;
    if (!line || !pts) return;
    const ll = (xy: [number, number][]) => xy.map(([x, y]) => lngLat(x, y));
    const lines: Feature[] = [];
    for (const leg of plan?.legs ?? []) {
      if (leg.line.length > 1)
        lines.push({
          type: 'Feature',
          properties: { k: 'road' },
          geometry: { type: 'LineString', coordinates: ll(leg.line) },
        });
      for (const w of [leg.walkStart, leg.walkEnd])
        if (w)
          lines.push({
            type: 'Feature',
            properties: { k: 'walk' },
            geometry: { type: 'LineString', coordinates: ll(w) },
          });
    }
    void line.setData({ type: 'FeatureCollection', features: lines });
    void pts.setData({
      type: 'FeatureCollection',
      features: stops.map((s, i) => ({
        type: 'Feature',
        properties: { n: i, img: `${i === stops.length - 1 && stops.length > 1 ? 'stopz' : 'stop'}:${i + 1}` },
        geometry: { type: 'Point', coordinates: lngLat(s.x, s.y) },
      })),
    });
  }

  setFound(i: number, found: boolean) {
    this.map.setFeatureState({ source: 'pins', id: i }, { found });
  }

  select(indexes: number[]) {
    const src = this.map.getSource('sel') as GeoJSONSource | undefined;
    void src?.setData({ type: 'FeatureCollection', features: indexes.map((i) => this.features[i]!).filter(Boolean) });
  }

  showDistrict(d: District | null) {
    const src = this.map.getSource('district') as GeoJSONSource | undefined;
    if (!src) return;
    void src.setData(
      d
        ? {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'Polygon',
              coordinates: d.rings.map((ring) => ring.map(([x, y]) => lngLat(x, y))),
            },
          }
        : { type: 'FeatureCollection', features: [] },
    );
  }

  setStyle(style: MapStyle) {
    this.style = style;
    this.map.setLayoutProperty('base-night', 'visibility', style === 'night' ? 'visible' : 'none');
    this.map.setLayoutProperty('base-day', 'visibility', style === 'day' ? 'visible' : 'none');
  }

  getStyle(): MapStyle {
    return this.style;
  }

  flyTo(x: number, y: number, appZoom?: number) {
    const zoom = Math.max(this.map.getZoom(), toMapZoom(appZoom ?? 5));
    this.map.flyTo({ center: lngLat(x, y), zoom, speed: 1.6, essential: true });
  }

  fit(points: [number, number][], padding: { left: number; bottom: number }, maxAppZoom = 5) {
    if (points.length === 0) return;
    this.map.fitBounds(boundsOf(points, 4), {
      padding: { top: 48, right: 48, ...this.paddingFor(padding) },
      maxZoom: toMapZoom(maxAppZoom),
      duration: 900,
    });
  }

  openPopup(i: number, content: HTMLElement): Popup {
    this.closePopup();
    const pinned = this.map.getZoom() >= toMapZoom(PIN_ZOOM);
    this.popup = new Popup({
      offset: pinned ? [0, -34] : 10,
      maxWidth: '340px',
      className: 'lm-popup',
      focusAfterOpen: false,
    })
      .setLngLat(lngLat(this.data.x[i]!, this.data.y[i]!))
      .setDOMContent(content)
      .addTo(this.map);
    return this.popup;
  }

  /** A popup at any point (for the user's own pins). */
  openPopupAt(x: number, y: number, content: HTMLElement): Popup {
    this.closePopup();
    this.popup = new Popup({ offset: [0, -40], maxWidth: '320px', className: 'lm-popup', focusAfterOpen: false })
      .setLngLat(lngLat(x, y))
      .setDOMContent(content)
      .addTo(this.map);
    return this.popup;
  }

  /** The user's own pins, from the synced store. */
  setMyPins(pins: { id: string; x: number; y: number }[]) {
    const src = this.map.getSource('my-pins') as GeoJSONSource | undefined;
    if (!src) return;
    void src.setData({
      type: 'FeatureCollection',
      features: pins.map((p) => ({
        type: 'Feature',
        properties: { id: p.id },
        geometry: { type: 'Point', coordinates: lngLat(p.x, p.y) },
      })),
    });
  }

  closePopup() {
    this.popup?.remove();
    this.popup = null;
  }

  view(): View {
    const c = this.map.getCenter();
    const { x, y } = fromLngLat(c.lng, c.lat);
    return { zoom: toAppZoom(this.map.getZoom()), x, y };
  }

  zoomBy(delta: number) {
    this.map.zoomTo(this.map.getZoom() + delta, { duration: 250 });
  }
}
