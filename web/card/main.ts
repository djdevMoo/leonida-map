/**
 * The map card Claude shows in the chat (MCP Apps). The connector's tools put a CardData in their result's _meta;
 * the host passes the result here. The card talks to the host with a few JSON-RPC messages over postMessage (the
 * official helper library is ~130 KB gzipped, more than this whole card), so it can mark places found, ask Claude
 * for directions and open the full map.
 */
import { PMTiles } from 'pmtiles';
import { CARD_META, type CardConfig, type CardData, type CardPlace } from '../../shared/card.ts';
import { SplitSource } from '../src/tiles.ts';
import css from './card.css?inline';
import { CardMap } from './view.ts';

declare global {
  interface Window {
    __LEONIDA_CARD__?: CardConfig;
  }
}

const PROTOCOL = '2026-01-26';
const INLINE_HEIGHT = 440;

// --- Host bridge (JSON-RPC 2.0 over postMessage to the parent frame)

type Json = Record<string, unknown>;
let nextId = 1;
const waiting = new Map<number, { ok: (v: Json) => void; fail: (e: Error) => void }>();
const handlers: Record<string, (params: Json) => void> = {};

function send(msg: Json) {
  window.parent.postMessage({ jsonrpc: '2.0', ...msg }, '*');
}

function request(method: string, params: Json = {}): Promise<Json> {
  const id = nextId++;
  send({ id, method, params });
  return new Promise((ok, fail) => waiting.set(id, { ok, fail }));
}

const notify = (method: string, params: Json = {}) => send({ method, params });

window.addEventListener('message', (e) => {
  if (e.source !== window.parent) return;
  const m = e.data as Json | null;
  if (!m || m.jsonrpc !== '2.0') return;
  if ('id' in m && ('result' in m || 'error' in m)) {
    const w = waiting.get(m.id as number);
    waiting.delete(m.id as number);
    if (!w) return;
    if (m.error) w.fail(new Error(String((m.error as Json).message ?? 'Host error')));
    else w.ok((m.result ?? {}) as Json);
    return;
  }
  if (typeof m.method !== 'string') return;
  handlers[m.method]?.((m.params ?? {}) as Json);
  // Requests from the host (teardown, ping) want an answer.
  if ('id' in m) send({ id: m.id, result: {} });
});

// --- Page

const config = window.__LEONIDA_CARD__!;
document.head.append(Object.assign(document.createElement('style'), { textContent: css }));
const root = document.getElementById('app')!;
root.innerHTML = `
<header><h1 id="title">Leonida Map</h1>
<button id="fit" class="icon" aria-label="Show everything" title="Show everything">⌖</button>
<button id="full" class="icon" aria-label="Full screen" title="Full screen" hidden>⤢</button>
<button id="open" class="link">Open map ↗</button></header>
<p id="summary" hidden></p>
<div id="stage"><canvas id="map" aria-label="Map"></canvas>
<div class="zoom"><button id="in" aria-label="Zoom in">+</button><button id="out" aria-label="Zoom out">−</button></div>
<p id="status">Loading…</p></div>
<section id="sheet" hidden></section>
<footer><a id="credit" href="#">Map data from Open GTA 6 Map (fbritoferreira), CC BY 4.0</a></footer>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const tiles = new PMTiles(new SplitSource(config.tiles.base, config.tiles.bytes, config.origin));
const map = new CardMap($<HTMLCanvasElement>('map'), tiles);
let card: CardData | null = null;
let displayMode = 'inline';
let canFullscreen = false;

const openLink = (url: string) => void request('ui/open-link', { url }).catch(() => window.open(url, '_blank'));

function setHeight() {
  if (displayMode === 'inline') notify('ui/notifications/size-changed', { height: document.body.scrollHeight });
}

function render(data: CardData) {
  card = data;
  $('title').textContent = data.title;
  const summary = $('summary');
  summary.hidden = !data.route?.summary;
  summary.textContent = data.route?.summary ?? '';
  $('status').hidden = data.places.length > 0;
  $('status').textContent = 'Nothing to show on the map.';
  $('sheet').hidden = true;
  map.setData(data);
  setHeight();
}

function showSheet(p: CardPlace | null) {
  const sheet = $('sheet');
  if (!p) {
    sheet.hidden = true;
    setHeight();
    return;
  }
  sheet.hidden = false;
  sheet.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = `${p.n !== undefined ? `${p.n}. ` : ''}${p.name}`;
  const sub = document.createElement('p');
  sub.textContent = `${p.sub}${p.community ? ' · community entry, unconfirmed' : ''}`;
  const row = document.createElement('div');
  row.className = 'actions';
  if (!p.point) {
    const found = button(p.found ? '✓ Found' : 'Mark found', p.found ? 'on' : 'primary', async (b) => {
      b.disabled = true;
      const want = !p.found;
      try {
        const res = await request('tools/call', { name: 'set_found', arguments: { ids: [p.id], found: want } });
        if (res.isError) throw new Error('refused');
        p.found = want;
        map.update(p.id, want);
        showSheet(p);
      } catch {
        b.disabled = false;
        b.textContent = 'Couldn’t save: try again';
      }
    });
    row.append(found);
  }
  row.append(
    button('Directions', '', () =>
      request('ui/message', {
        role: 'user',
        content: [{ type: 'text', text: `Route me to ${p.name}${p.point ? '' : ` (${p.id})`} on the Leonida map.` }],
      }).catch(() => {}),
    ),
  );
  if (!p.point) row.append(button('Open ↗', '', () => openLink(`${config.origin}/?id=${encodeURIComponent(p.id)}`)));
  sheet.append(h, sub, row);
  setHeight();
}

function button(label: string, kind: string, onClick: (b: HTMLButtonElement) => unknown) {
  const b = document.createElement('button');
  b.textContent = label;
  if (kind) b.className = kind;
  b.addEventListener('click', () => onClick(b));
  return b;
}

map.onPick = showSheet;
$('in').addEventListener('click', () => map.zoomBy(1.6));
$('out').addEventListener('click', () => map.zoomBy(1 / 1.6));
$('fit').addEventListener('click', () => map.fit());
$('open').addEventListener('click', () => openLink(card?.link ?? config.origin));
$('credit').addEventListener('click', (e) => {
  e.preventDefault();
  openLink('https://github.com/fbritoferreira/gta6');
});
$('full').addEventListener('click', async () => {
  const want = displayMode === 'fullscreen' ? 'inline' : 'fullscreen';
  const res = await request('ui/request-display-mode', { mode: want }).catch(() => ({}) as Json);
  applyMode(String(res.mode ?? displayMode));
});

function applyMode(mode: string) {
  displayMode = mode;
  document.body.classList.toggle('fullscreen', mode === 'fullscreen');
  $('full').textContent = mode === 'fullscreen' ? '⤡' : '⤢';
  $('full').setAttribute('aria-label', mode === 'fullscreen' ? 'Leave full screen' : 'Full screen');
  map.redraw();
  setHeight();
}

function applyContext(ctx: Json) {
  if (Array.isArray(ctx.availableDisplayModes)) {
    canFullscreen = ctx.availableDisplayModes.includes('fullscreen');
    $('full').hidden = !canFullscreen;
  }
  if (typeof ctx.displayMode === 'string' && ctx.displayMode !== displayMode) applyMode(ctx.displayMode);
  const inset = ctx.safeAreaInsets as { bottom?: number } | undefined;
  if (inset?.bottom) document.body.style.paddingBottom = `${inset.bottom}px`;
}

handlers['ui/notifications/tool-result'] = (result) => {
  const data = (result._meta as Json | undefined)?.[CARD_META] as CardData | undefined;
  if (data) render(data);
  else {
    $('status').hidden = false;
    $('status').textContent = 'Nothing to show on the map.';
  }
};
handlers['ui/notifications/host-context-changed'] = applyContext;
handlers['ui/notifications/tool-cancelled'] = () => {
  $('status').textContent = 'Cancelled.';
};

document.documentElement.style.setProperty('--inline-height', `${INLINE_HEIGHT}px`);
void request('ui/initialize', {
  appInfo: { name: 'leonida-map-card', version: '1.0.0' },
  appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
  protocolVersion: PROTOCOL,
})
  .then((res) => {
    applyContext((res.hostContext ?? {}) as Json);
    notify('ui/notifications/initialized');
    setHeight();
  })
  .catch(() => {
    $('status').textContent = 'This card needs Claude to show it.';
  });
