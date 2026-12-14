/**
 * graph.bin: the road network, built by `pnpm graph` (pipeline/build-graph.ts) and read by the browser's route
 * worker and, in phase 4, the Cloudflare Worker.
 *
 * Layout (little-endian):
 *   "LMG1"  u32 metaLength  meta JSON (GraphMeta)
 *   then a varint stream:
 *     nodes:  x, y as zigzag deltas from the previous node, quantised to uint16 steps (shared/coords.ts)
 *     edges:  from-node delta (zigzag), to-node delta from `from` (zigzag), kind, interior point count,
 *             interior points as zigzag deltas, starting from the from-node
 * Every edge's polyline runs from its `from` node through its interior points to its `to` node. Roads have no
 * direction in the data, so every edge is two-way.
 */
import { dequantise, quantise } from './coords.ts';

export const ROAD_KINDS = ['highway', 'main', 'street', 'minor'] as const;
export type RoadKind = (typeof ROAD_KINDS)[number];

export interface Landmark {
  name: string;
  x: number;
  y: number;
}

export interface Shield {
  ref: string;
  x: number;
  y: number;
}

export interface GraphMeta {
  version: 1;
  nodes: number;
  edges: number;
  points: number;
  kinds: RoadKind[];
  /** Named places for turn-by-turn text ("by Starlet Motel"). */
  landmarks: Landmark[];
  /** Road number signs from upstream routes.json (I-404, CR-62...). */
  shields: Shield[];
  source: { repo: string; commit: string };
}

/** Graph as built in the pipeline, before encoding. Coordinates in map units. */
export interface RawGraph {
  nodes: [number, number][];
  edges: { from: number; to: number; kind: number; points: [number, number][] }[];
}

export interface Graph {
  meta: GraphMeta;
  nodeX: Float32Array;
  nodeY: Float32Array;
  edgeFrom: Uint32Array;
  edgeTo: Uint32Array;
  edgeKind: Uint8Array;
  /** Length in map units. */
  edgeLen: Float32Array;
  /** Edge e's polyline is points [ptStart[e], ptStart[e+1]) of ptX/ptY, from-node first. */
  ptStart: Uint32Array;
  ptX: Float32Array;
  ptY: Float32Array;
  /** Edges at node n: adjEdge[adjStart[n] .. adjStart[n+1]). */
  adjStart: Uint32Array;
  adjEdge: Uint32Array;
}

const MAGIC = 0x31474d4c; // "LMG1"

class Writer {
  private buf = new Uint8Array(1 << 20);
  length = 0;
  private grow(n: number) {
    if (this.length + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + n));
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
  uvar(v: number) {
    this.grow(5);
    while (v >= 0x80) {
      this.buf[this.length++] = (v & 0x7f) | 0x80;
      v >>>= 7;
    }
    this.buf[this.length++] = v;
  }
  svar(v: number) {
    this.uvar(v >= 0 ? v * 2 : -v * 2 - 1);
  }
  bytes() {
    return this.buf.subarray(0, this.length);
  }
}

export function encodeGraph(g: RawGraph, meta: Omit<GraphMeta, 'nodes' | 'edges' | 'points' | 'version'>): Uint8Array {
  const w = new Writer();
  const qx = g.nodes.map(([x]) => quantise(x));
  const qy = g.nodes.map(([, y]) => quantise(y));
  let px = 0;
  let py = 0;
  for (let i = 0; i < g.nodes.length; i++) {
    w.svar(qx[i]! - px);
    w.svar(qy[i]! - py);
    px = qx[i]!;
    py = qy[i]!;
  }
  let prevFrom = 0;
  let points = 0;
  for (const e of g.edges) {
    w.svar(e.from - prevFrom);
    w.svar(e.to - e.from);
    prevFrom = e.from;
    w.uvar(e.kind);
    const inner = e.points.slice(1, -1);
    w.uvar(inner.length);
    let lx = qx[e.from]!;
    let ly = qy[e.from]!;
    for (const [x, y] of inner) {
      const ix = quantise(x);
      const iy = quantise(y);
      w.svar(ix - lx);
      w.svar(iy - ly);
      lx = ix;
      ly = iy;
    }
    points += inner.length + 2;
  }
  const full: GraphMeta = { version: 1, nodes: g.nodes.length, edges: g.edges.length, points, ...meta };
  const metaBytes = new TextEncoder().encode(JSON.stringify(full));
  const body = w.bytes();
  const out = new Uint8Array(8 + metaBytes.length + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, metaBytes.length, true);
  out.set(metaBytes, 8);
  out.set(body, 8 + metaBytes.length);
  return out;
}

export function decodeGraph(input: ArrayBuffer | Uint8Array): Graph {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('Not a graph.bin file');
  const metaLen = view.getUint32(4, true);
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + metaLen))) as GraphMeta;
  let p = 8 + metaLen;
  const uvar = () => {
    let v = 0;
    let shift = 0;
    let b: number;
    do {
      b = bytes[p++]!;
      v += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b & 0x80);
    return v;
  };
  const svar = () => {
    const u = uvar();
    return u % 2 ? -(u + 1) / 2 : u / 2;
  };

  const { nodes: n, edges: m, points } = meta;
  const qx = new Int32Array(n);
  const qy = new Int32Array(n);
  const nodeX = new Float32Array(n);
  const nodeY = new Float32Array(n);
  let x = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    x += svar();
    y += svar();
    qx[i] = x;
    qy[i] = y;
    nodeX[i] = dequantise(x);
    nodeY[i] = dequantise(y);
  }

  const edgeFrom = new Uint32Array(m);
  const edgeTo = new Uint32Array(m);
  const edgeKind = new Uint8Array(m);
  const edgeLen = new Float32Array(m);
  const ptStart = new Uint32Array(m + 1);
  const ptX = new Float32Array(points);
  const ptY = new Float32Array(points);
  const degree = new Uint32Array(n);
  let from = 0;
  let k = 0;
  for (let e = 0; e < m; e++) {
    from += svar();
    const to = from + svar();
    edgeFrom[e] = from;
    edgeTo[e] = to;
    edgeKind[e] = uvar();
    degree[from]!++;
    degree[to]!++;
    const inner = uvar();
    ptStart[e] = k;
    let lx = qx[from]!;
    let ly = qy[from]!;
    ptX[k] = nodeX[from]!;
    ptY[k] = nodeY[from]!;
    k++;
    for (let i = 0; i < inner; i++) {
      lx += svar();
      ly += svar();
      ptX[k] = dequantise(lx);
      ptY[k] = dequantise(ly);
      k++;
    }
    ptX[k] = nodeX[to]!;
    ptY[k] = nodeY[to]!;
    k++;
    let len = 0;
    for (let i = ptStart[e]! + 1; i < k; i++) len += Math.hypot(ptX[i]! - ptX[i - 1]!, ptY[i]! - ptY[i - 1]!);
    edgeLen[e] = len;
  }
  ptStart[m] = k;

  const adjStart = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) adjStart[i + 1] = adjStart[i]! + degree[i]!;
  const fillAt = adjStart.slice(0, n);
  const adjEdge = new Uint32Array(adjStart[n]!);
  for (let e = 0; e < m; e++) {
    adjEdge[fillAt[edgeFrom[e]!]!++] = e;
    adjEdge[fillAt[edgeTo[e]!]!++] = e;
  }
  return { meta, nodeX, nodeY, edgeFrom, edgeTo, edgeKind, edgeLen, ptStart, ptX, ptY, adjStart, adjEdge };
}
