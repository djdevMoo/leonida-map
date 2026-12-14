/**
 * Compact pin file (pins.bin), loaded on first paint. Budget: 120 KB gzipped (docs/BRIEF.md section 7).
 *
 * Layout, little-endian:
 *   "LMP1"            4-byte magic
 *   u32               byte length of the meta JSON
 *   meta JSON         UTF-8, space-padded to a multiple of 4
 *   u16[n] x, u16[n] y   map coordinates quantised to 0..65535 over 0..1024
 *   u8[n] kind, u8[n] type, u8[n] area, u8[n] icon, u8[n] flags   indexes into the meta tables (255 = none)
 *   ids               UTF-8, joined with "\n"
 */
import { dequantise, quantise } from './coords.ts';

export const PIN_MAGIC = 'LMP1';
export const NO_AREA = 255;
export const NO_ICON = 255;

export const PinFlag = {
  community: 1,
  ultimate: 2,
  // 4 was `screenshot`; screenshots are no longer used (see docs/DECISIONS.md).
  overridden: 8,
} as const;

export interface PinMeta {
  count: number;
  kinds: string[];
  types: string[];
  areas: string[];
  /** Pin icon slugs (icons/pins/<slug>.webp). */
  icons: string[];
  /** Grid cell size (map units) of the detail chunks; see detailChunk(). */
  chunk: number;
}

export interface Pins {
  meta: PinMeta;
  ids: string[];
  x: Uint16Array;
  y: Uint16Array;
  kind: Uint8Array;
  type: Uint8Array;
  area: Uint8Array;
  icon: Uint8Array;
  flags: Uint8Array;
}

export interface PinInput {
  id: string;
  x: number;
  y: number;
  kind: string;
  type: string;
  area: string | null;
  icon: string | null;
  flags: number;
}

export function encodePins(input: PinInput[], chunk: number): Uint8Array {
  const table = (values: string[]) => [...new Set(values)].sort();
  const kinds = table(input.map((p) => p.kind));
  const types = table(input.map((p) => p.type));
  const areas = table(input.flatMap((p) => (p.area ? [p.area] : [])));
  const icons = table(input.flatMap((p) => (p.icon ? [p.icon] : [])));
  for (const [name, t] of [
    ['kinds', kinds],
    ['types', types],
    ['areas', areas],
    ['icons', icons],
  ] as const) {
    if (t.length > 255) throw new Error(`Too many ${name} for a u8 index: ${t.length}`);
  }

  const n = input.length;
  const meta: PinMeta = { count: n, kinds, types, areas, icons, chunk };
  const enc = new TextEncoder();
  let metaBytes = enc.encode(JSON.stringify(meta));
  const padded = Math.ceil(metaBytes.length / 4) * 4;
  if (padded !== metaBytes.length) {
    const p = new Uint8Array(padded).fill(0x20);
    p.set(metaBytes);
    metaBytes = p;
  }
  const idBytes = enc.encode(input.map((p) => p.id).join('\n'));

  const header = 8 + metaBytes.length;
  const buf = new Uint8Array(header + n * 2 * 2 + n * 5 + idBytes.length);
  const view = new DataView(buf.buffer);
  buf.set(enc.encode(PIN_MAGIC), 0);
  view.setUint32(4, metaBytes.length, true);
  buf.set(metaBytes, 8);

  const kindIx = new Map(kinds.map((k, i) => [k, i]));
  const typeIx = new Map(types.map((k, i) => [k, i]));
  const areaIx = new Map(areas.map((k, i) => [k, i]));
  const iconIx = new Map(icons.map((k, i) => [k, i]));
  let o = header;
  for (const axis of ['x', 'y'] as const) {
    for (const p of input) {
      view.setUint16(o, quantise(p[axis]), true);
      o += 2;
    }
  }
  for (const p of input) buf[o++] = kindIx.get(p.kind)!;
  for (const p of input) buf[o++] = typeIx.get(p.type)!;
  for (const p of input) buf[o++] = p.area ? areaIx.get(p.area)! : NO_AREA;
  for (const p of input) buf[o++] = p.icon ? iconIx.get(p.icon)! : NO_ICON;
  for (const p of input) buf[o++] = p.flags;
  buf.set(idBytes, o);
  return buf;
}

export function decodePins(bytes: ArrayBuffer | Uint8Array): Pins {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dec = new TextDecoder();
  if (dec.decode(buf.subarray(0, 4)) !== PIN_MAGIC) throw new Error('Not a pins.bin file');
  const metaLen = view.getUint32(4, true);
  const meta = JSON.parse(dec.decode(buf.subarray(8, 8 + metaLen))) as PinMeta;
  const n = meta.count;
  let o = 8 + metaLen;

  // Copy so the typed arrays are aligned regardless of the source buffer's offset.
  const u16 = () => {
    const out = new Uint16Array(n);
    for (let i = 0; i < n; i++, o += 2) out[i] = view.getUint16(o, true);
    return out;
  };
  const u8 = () => {
    const out = buf.slice(o, o + n);
    o += n;
    return out;
  };
  const x = u16();
  const y = u16();
  const kind = u8();
  const type = u8();
  const area = u8();
  const icon = u8();
  const flags = u8();
  const ids = n ? dec.decode(buf.subarray(o)).split('\n') : [];
  return { meta, ids, x, y, kind, type, area, icon, flags };
}

export function pinX(pins: Pins, i: number): number {
  return dequantise(pins.x[i]!);
}

export function pinY(pins: Pins, i: number): number {
  return dequantise(pins.y[i]!);
}

/** Name of the detail chunk holding a location's full record: a grid cell of `size` map units. */
export function detailChunk(x: number, y: number, size: number): string {
  return `${Math.floor(x / size)}_${Math.floor(y / size)}`;
}
