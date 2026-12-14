/**
 * A small canvas map for the card inside Claude: the night base map, a route and some pins, with pan, pinch and
 * wheel zoom. It's not MapLibre: the card has to load fast inside a chat and run in the host's sandbox, which may
 * refuse the web workers MapLibre needs. It only draws when something changed.
 */
import type { PMTiles } from 'pmtiles';
import type { CardData, CardPlace } from '../../shared/card.ts';
import { OFFSET, TILE_BOUNDS, WORLD } from '../../shared/projection.ts';

const TILE_PX = 512;
const MAX_TILES = 160;
const PIN_R = 7;
const MIN_SCALE = 0.4; // px per map unit: the whole island fits a phone
const MAX_SCALE = 96;

interface Tile {
  img: ImageBitmap | null;
  done: boolean;
}

export class CardMap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tiles: PMTiles;
  private readonly cache = new Map<string, Tile>();
  private zooms: [number, number] = [0, 0];
  private tileType = 'image/webp';
  private data: CardData | null = null;
  private cx = 500;
  private cy = 480;
  /** CSS px per map unit. */
  private scale = 1;
  private frame = 0;
  private selected: string | null = null;
  onPick: (p: CardPlace | null) => void = () => {};

  constructor(canvas: HTMLCanvasElement, tiles: PMTiles) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.tiles = tiles;
    void tiles
      .getHeader()
      .then((h) => {
        this.zooms = [h.minZoom, h.maxZoom];
        this.tileType =
          ['', 'application/x-protobuf', 'image/png', 'image/jpeg', 'image/webp', 'image/avif'][h.tileType] ??
          'image/webp';
        this.redraw();
      })
      .catch(() => {});
    new ResizeObserver(() => this.redraw()).observe(canvas);
    this.listen();
  }

  setData(data: CardData) {
    this.data = data;
    this.fit();
  }

  /** Marks a place found or not, as the card's buttons change it. */
  update(id: string, found: boolean) {
    const p = this.data?.places.find((q) => q.id === id);
    if (p) p.found = found;
    this.redraw();
  }

  select(id: string | null) {
    this.selected = id;
    this.redraw();
  }

  fit() {
    const pts: [number, number][] = [];
    for (const p of this.data?.places ?? []) pts.push([p.x, p.y]);
    for (const l of this.data?.route?.lines ?? []) pts.push(...l);
    const { width, height } = this.size();
    const focus = this.data?.focus;
    if (!pts.length && focus) {
      // App zoom z shows 2^z px per map unit (shared/projection.ts).
      this.cx = focus.x;
      this.cy = focus.y;
      this.scale = clamp(2 ** focus.zoom, MIN_SCALE, MAX_SCALE);
    }
    if (!pts.length || !width) {
      this.redraw();
      return;
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    this.cx = (x0 + x1) / 2;
    this.cy = (y0 + y1) / 2;
    const pad = 48;
    this.scale = clamp(
      Math.min((width - pad * 2) / Math.max(x1 - x0, 1), (height - pad * 2) / Math.max(y1 - y0, 1)),
      MIN_SCALE,
      pts.length === 1 ? 24 : MAX_SCALE,
    );
    this.redraw();
  }

  zoomBy(f: number, ax?: number, ay?: number) {
    const { width, height } = this.size();
    const px = ax ?? width / 2;
    const py = ay ?? height / 2;
    const before = this.toMap(px, py);
    this.scale = clamp(this.scale * f, MIN_SCALE, MAX_SCALE);
    const after = this.toMap(px, py);
    this.cx += before.x - after.x;
    this.cy += before.y - after.y;
    this.redraw();
  }

  private size() {
    return { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
  }

  private toMap(px: number, py: number) {
    const { width, height } = this.size();
    return { x: this.cx + (px - width / 2) / this.scale, y: this.cy + (py - height / 2) / this.scale };
  }

  private toPx(x: number, y: number): [number, number] {
    const { width, height } = this.size();
    return [(x - this.cx) * this.scale + width / 2, (y - this.cy) * this.scale + height / 2];
  }

  redraw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  // --- Drawing

  private draw() {
    const { width, height } = this.size();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#0b1220';
    c.fillRect(0, 0, width, height);
    this.drawTiles(width, height, dpr);
    this.drawRoute();
    this.drawPins();
  }

  private drawTiles(width: number, height: number, dpr: number) {
    const [zMin, zMax] = this.zooms;
    if (zMax === 0) return;
    // Pick the tile zoom whose pixels best match the screen's.
    const want = Math.ceil(Math.log2((this.scale * dpr * WORLD) / TILE_PX) - 0.3);
    const z = clamp(want, zMin, zMax);
    const tl = this.toMap(0, 0);
    const br = this.toMap(width, height);
    const unitsPerTile = WORLD / 2 ** z;
    const range = (a: number, b: number, lo: number, hi: number) => [
      Math.floor((Math.max(a, lo) + OFFSET) / unitsPerTile),
      Math.floor((Math.min(b, hi) + OFFSET) / unitsPerTile),
    ];
    const [tx0, tx1] = range(tl.x, br.x, TILE_BOUNDS.minX, TILE_BOUNDS.maxX - 0.001);
    const [ty0, ty1] = range(tl.y, br.y, TILE_BOUNDS.minY, TILE_BOUNDS.maxY - 0.001);
    const c = this.ctx;
    c.imageSmoothingQuality = 'high';
    for (let tx = tx0!; tx <= tx1!; tx++)
      for (let ty = ty0!; ty <= ty1!; ty++) {
        // Draw the best tile we have for this spot: this zoom, or a parent cropped to fit.
        for (let pz = z; pz >= zMin; pz--) {
          const shift = z - pz;
          const px = tx >> shift;
          const py = ty >> shift;
          const t = this.tile(pz, px, py, pz === z);
          if (!t?.img) continue;
          const sub = 2 ** shift;
          // The image's own size: the archive's tiles needn't be TILE_PX wide.
          const sw = t.img.width / sub;
          const sx = (tx - px * sub) * sw;
          const sy = (ty - py * sub) * sw;
          const [dx, dy] = this.toPx(tx * unitsPerTile - OFFSET, ty * unitsPerTile - OFFSET);
          const ds = unitsPerTile * this.scale;
          c.drawImage(t.img, sx, sy, sw, sw, dx, dy, ds + 0.5, ds + 0.5);
          break;
        }
      }
  }

  /** A tile from the cache, starting its load if `load` is set. */
  private tile(z: number, x: number, y: number, load: boolean): Tile | undefined {
    const key = `${z}/${x}/${y}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    if (!load) return undefined;
    const t: Tile = { img: null, done: false };
    this.cache.set(key, t);
    if (this.cache.size > MAX_TILES) {
      const [oldKey, old] = this.cache.entries().next().value!;
      old.img?.close();
      this.cache.delete(oldKey);
    }
    void this.tiles
      .getZxy(z, x, y)
      .then(async (r) => {
        if (r?.data) t.img = await createImageBitmap(new Blob([r.data], { type: this.tileType }));
      })
      .catch(() => {})
      .finally(() => {
        t.done = true;
        this.redraw();
      });
    return t;
  }

  private drawRoute() {
    const r = this.data?.route;
    if (!r) return;
    const c = this.ctx;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    const path = (line: [number, number][]) => {
      c.beginPath();
      line.forEach(([x, y], i) => {
        const [px, py] = this.toPx(x, y);
        if (i) c.lineTo(px, py);
        else c.moveTo(px, py);
      });
    };
    c.setLineDash([4, 6]);
    c.strokeStyle = 'rgba(255,255,255,.8)';
    c.lineWidth = 2;
    for (const h of r.hops) {
      path(h);
      c.stroke();
    }
    c.setLineDash([]);
    for (const [colour, w] of [
      ['#0a3a52', 8],
      ['#4cc9f0', 4.5],
    ] as const) {
      c.strokeStyle = colour;
      c.lineWidth = w;
      for (const l of r.lines) {
        path(l);
        c.stroke();
      }
    }
  }

  private drawPins() {
    const c = this.ctx;
    const places = [...(this.data?.places ?? [])].sort(
      (a, b) => Number(a.id === this.selected) - Number(b.id === this.selected),
    );
    for (const p of places) {
      const [x, y] = this.toPx(p.x, p.y);
      const sel = p.id === this.selected;
      const r = sel ? PIN_R + 3 : PIN_R;
      c.globalAlpha = p.found && !sel ? 0.55 : 1;
      c.beginPath();
      c.arc(x, y, r + 2, 0, Math.PI * 2);
      c.fillStyle = sel ? '#ffffff' : '#0b0e14';
      c.fill();
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      if (p.community) {
        // Hollow: unconfirmed community entry.
        c.fillStyle = '#0b0e14';
        c.fill();
        c.lineWidth = 3;
        c.strokeStyle = p.colour;
        c.stroke();
      } else {
        c.fillStyle = p.colour;
        c.fill();
      }
      if (p.n !== undefined || p.found) {
        c.fillStyle = p.community ? '#ffffff' : '#0b0e14';
        c.font = `700 ${p.n !== undefined && p.n > 99 ? 8 : 10}px system-ui, sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(p.found ? '✓' : String(p.n), x, y + 0.5);
      }
      c.globalAlpha = 1;
    }
  }

  // --- Input

  private pick(px: number, py: number): CardPlace | null {
    let best: CardPlace | null = null;
    let bestD = 18;
    for (const p of this.data?.places ?? []) {
      const [x, y] = this.toPx(p.x, p.y);
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private listen() {
    const el = this.canvas;
    const pointers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;
    const local = (e: PointerEvent | WheelEvent) => {
      const b = el.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      moved = 0;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      }
    });
    el.addEventListener('pointermove', (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const now = local(e);
      pointers.set(e.pointerId, now);
      if (pointers.size === 1) {
        moved += Math.hypot(now.x - prev.x, now.y - prev.y);
        this.cx -= (now.x - prev.x) / this.scale;
        this.cy -= (now.y - prev.y) / this.scale;
        this.redraw();
      } else if (pointers.size === 2) {
        moved = 99;
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch) this.zoomBy(d / pinch, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
        pinch = d;
      }
    });
    const end = (e: PointerEvent) => {
      const at = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = 0;
      if (at && moved < 6 && e.type === 'pointerup' && pointers.size === 0) {
        const p = this.pick(at.x, at.y);
        this.select(p?.id ?? null);
        this.onPick(p);
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const { x, y } = local(e);
        this.zoomBy(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0018)), x, y);
      },
      { passive: false },
    );
    el.addEventListener('dblclick', (e) => {
      const { x, y } = local(e as unknown as PointerEvent);
      this.zoomBy(2, x, y);
    });
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
