import { districtAt, type District } from '../../shared/geo.ts';
import { PinFlag } from '../../shared/pins.ts';
import { categoryByKey, loadDetail, loadDistricts, loadPins, type Data } from './data.ts';
import { renderDetail } from './detail.ts';
import { debounce, fill, h, toast } from './dom.ts';
import type { LeonidaMap, MapStyle } from './map.ts';
import { fmtDuration } from '../../shared/route.ts';
import { renderImport } from './import.ts';
import { renderMyPin } from './mypins.ts';
import { renderRoutePanel } from './route-panel.ts';
import { decodeStops, encodeStops, parseMode, plan as planRoute, type Mode, type Plan, type Stop } from './routing.ts';
import { loadIndex, search, type Results } from './search.ts';
import {
  defaultKinds,
  presentKinds,
  readUrl,
  visibleIndexes,
  writeUrl,
  type ConfidenceFilter,
  type Filters,
  type FoundFilter,
  type View,
} from './state.ts';
import { store, type SyncStatus } from './store.ts';

type Snap = 'peek' | 'half' | 'full';

const mobileQuery = matchMedia('(max-width: 799px)');
const isMobile = () => mobileQuery.matches;

export async function startApp(root: HTMLElement) {
  // Pins and the map code load in parallel; the search index waits for the first tap on the search box.
  const [data, mapModule] = await Promise.all([loadPins(), import('./map.ts')]);
  // Break start-up into separate tasks so a slow phone can still handle a tap in between.
  await yieldToMain();
  new App(root, data, mapModule.LeonidaMap);
}

function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return s?.yield ? s.yield() : new Promise((done) => setTimeout(done, 0));
}

class App {
  private filters: Filters;
  private q = '';
  private selected: number | null = null;
  private highlighted: number[] = [];
  private view: View | null;
  private style: MapStyle;
  private picking = false;
  private districts: District[] = [];
  private snap: Snap = 'peek';

  // Route planning
  private panelView: 'home' | 'route' | 'import' = 'home';
  /** Waiting for a tap on the map to drop one of the user's own pins. */
  private pickingPin = false;
  /** Store versions this view last drew (see store.versions). */
  private seen = { ...store.versions };
  private stops: Stop[] = [];
  /** A `?route=` id not in the local copy yet: opened when the sync brings it. */
  private awaitingRoute: string | null = null;
  private mode: Mode = 'drive';
  private plan: Plan | null = null;
  private planning = false;
  private planError: string | null = null;
  private keepStart = true;
  private keepEnd = false;
  private pickingPoint = false;
  private pointCount = 0;

  private map: LeonidaMap;
  private data: Data;
  private panel!: HTMLElement;
  private scroller!: HTMLElement;
  private viewEl!: HTMLElement;
  private input!: HTMLInputElement;

  constructor(root: HTMLElement, data: Data, MapClass: typeof LeonidaMap) {
    this.data = data;
    const url = readUrl(data);
    this.filters = url.filters;
    this.q = url.q;
    this.view = url.view;
    this.style = url.style;
    const params = new URLSearchParams(location.search);
    this.mode = parseMode(params.get('mode'));
    const savedId = params.get('route');
    const saved = savedId ? store.routes().find((r) => r.id === savedId) : undefined;
    // A route saved elsewhere (another device, or Claude) may only arrive with the first sync.
    if (savedId && !saved) this.awaitingRoute = savedId;
    if (saved) {
      this.stops = saved.stops;
      this.mode = saved.mode;
    } else if (params.get('stops')) {
      this.stops = decodeStops(params.get('stops')!, (id) => {
        const i = data.index.get(id);
        return i === undefined
          ? null
          : { id, x: data.x[i]!, y: data.y[i]!, name: data.pins.meta.types[data.pins.type[i]!]! };
      });
    }
    if (this.stops.length) this.panelView = 'route';

    this.buildChrome(root);
    const mapEl = root.querySelector<HTMLElement>('#map')!;

    // Pins named in the link must be visible, whatever the kind filter says.
    const linked = [url.id, ...url.ids].filter((x): x is string => Boolean(x)).map((id) => data.index.get(id)!);
    for (const i of linked) this.filters.kinds.add(data.pins.meta.kinds[data.pins.kind[i]!]!);

    const focusPoints = linked.map((i) => [data.x[i]!, data.y[i]!] as [number, number]);
    this.map = new MapClass(
      mapEl,
      data,
      {
        onPin: (i) => this.select(i, { fly: false }),
        onMyPin: (id) => this.openMyPin(id),
        onBackground: (x, y) => this.onBackground(x, y),
        onMove: (v) => {
          this.view = v;
          this.syncUrl();
        },
      },
      {
        style: this.style,
        view: url.id || url.ids.length ? null : this.view,
        ...(focusPoints.length ? { bounds: focusPoints } : {}),
        padding: () => this.padding(),
      },
    );

    void this.map.whenReady().then(async () => {
      this.applyFilters();
      this.map.setMyPins(store.pins());
      if (url.ids.length) {
        this.highlighted = url.ids.map((id) => data.index.get(id)!);
        this.map.select(this.highlighted);
      }
      if (url.id) this.select(data.index.get(url.id)!, { fly: true });
      if (this.stops.length) {
        // Links carry ids only; fill in the real names from the detail chunks.
        this.stops = await Promise.all(this.stops.map((s) => (s.id ? this.stopFor(data.index.get(s.id)!) : s)));
        await this.replan({ fit: !url.view });
      }
      if (this.filters.district) {
        await this.ensureDistricts();
        const d = this.districts.find((x) => x.name === this.filters.district);
        this.map.showDistrict(d ?? null);
        if (d && !url.view && !linked.length) this.map.fit(d.rings.flat(), this.padding());
      }
      document.body.classList.add('map-ready');
      store.start();
    });

    // After the current handler, so a change made here can mark itself seen first.
    store.subscribe(() => queueMicrotask(() => this.onStoreChange()));
    this.render();
    if (this.q) {
      this.input.value = this.q;
      void this.runSearch();
      this.setSnap('half');
    }
  }

  // --- Chrome

  private buildChrome(root: HTMLElement) {
    // The panel shell is in index.html so the first paint doesn't wait for scripts.
    this.panel = root.querySelector<HTMLElement>('.panel')!;
    this.input = this.panel.querySelector<HTMLInputElement>('#q')!;
    this.scroller = this.panel.querySelector<HTMLElement>('.panel-scroll')!;
    this.viewEl = this.panel.querySelector<HTMLElement>('.view')!;
    this.input.addEventListener('focus', () => {
      void loadIndex(this.data);
      if (isMobile()) this.setSnap('full');
    });
    this.input.addEventListener(
      'input',
      debounce(() => {
        this.q = this.input.value.trim();
        void this.runSearch();
        this.syncUrl();
      }, 90),
    );

    this.enableSheetDrag(
      this.panel.querySelector<HTMLElement>('.grip')!,
      this.panel.querySelector<HTMLElement>('.bar')!,
    );

    const styleBtn = h(
      'button',
      {
        type: 'button',
        class: 'icon-btn',
        'aria-label': 'Switch day or night map',
        title: 'Day / night',
        onclick: () => {
          this.style = this.style === 'night' ? 'day' : 'night';
          this.map.setStyle(this.style);
          styleBtn.textContent = this.style === 'night' ? '☀' : '☾';
          this.syncUrl();
        },
      },
      this.style === 'night' ? '☀' : '☾',
    );
    const controls = h(
      'div',
      { class: 'controls' },
      h(
        'button',
        { type: 'button', class: 'icon-btn', 'aria-label': 'Zoom in', onclick: () => this.map.zoomBy(1) },
        '+',
      ),
      h(
        'button',
        { type: 'button', class: 'icon-btn', 'aria-label': 'Zoom out', onclick: () => this.map.zoomBy(-1) },
        '−',
      ),
      styleBtn,
    );

    root.append(controls);

    addEventListener('keydown', (e) => {
      if (e.key === '/' && document.activeElement !== this.input) {
        e.preventDefault();
        this.input.focus();
      } else if (e.key === 'Escape') this.closeDetail();
    });
    mobileQuery.addEventListener('change', () => this.render());
  }

  private enableSheetDrag(grip: HTMLElement, bar: HTMLElement) {
    let startY = 0;
    let startOffset = 0;
    let lastY = 0;
    let lastT = 0;
    let velocity = 0;
    let dragging = false;
    const offsetOf = () => this.panel.getBoundingClientRect().top;
    const down = (e: PointerEvent) => {
      if (!isMobile() || (e.target as HTMLElement).closest('input,button')) return;
      dragging = true;
      startY = lastY = e.clientY;
      lastT = e.timeStamp;
      startOffset = offsetOf();
      this.panel.classList.add('dragging');
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const top = Math.max(innerHeight * 0.06, startOffset + (e.clientY - startY));
      this.panel.style.setProperty('--sheet-top', `${top}px`);
      velocity = (e.clientY - lastY) / Math.max(1, e.timeStamp - lastT);
      lastY = e.clientY;
      lastT = e.timeStamp;
    };
    const up = () => {
      if (!dragging) return;
      dragging = false;
      this.panel.classList.remove('dragging');
      this.panel.style.removeProperty('--sheet-top');
      const top = offsetOf() + velocity * 180;
      const frac = top / innerHeight;
      this.setSnap(frac < 0.3 ? 'full' : frac < 0.72 ? 'half' : 'peek');
    };
    for (const el of [grip, bar]) {
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
    grip.addEventListener('click', () => this.setSnap(this.snap === 'peek' ? 'half' : 'peek'));
  }

  private setSnap(s: Snap) {
    this.snap = s;
    this.panel.dataset.snap = s;
  }

  private padding() {
    if (!isMobile()) return { left: (this.panel?.offsetWidth ?? 360) + 16, bottom: 0 };
    const visible = this.panel ? innerHeight - this.panel.getBoundingClientRect().top : 96;
    return { left: 0, bottom: Math.min(visible, innerHeight * 0.55) };
  }

  // --- Rendering

  private render() {
    if (this.selected !== null && isMobile()) this.renderMobileDetail();
    else if (this.q) void this.runSearch();
    else if (this.panelView === 'route') this.renderRoute();
    else if (this.panelView === 'import') this.renderImportView();
    else this.renderHome();
  }

  // --- Sync

  private onStoreChange() {
    const v = store.versions;
    if (v.found !== this.seen.found) this.applyFilters();
    if (v.pins !== this.seen.pins) this.map.setMyPins(store.pins());
    const routesChanged = v.routes !== this.seen.routes;
    // Notes don't show in the panel, so typing one doesn't redraw it.
    const panelChanged = v.found !== this.seen.found || v.pins !== this.seen.pins || routesChanged;
    this.seen = { ...v };
    if (routesChanged && this.awaitingRoute) {
      const saved = store.routes().find((r) => r.id === this.awaitingRoute);
      if (saved) {
        this.awaitingRoute = null;
        this.stops = saved.stops;
        this.mode = saved.mode;
        this.panelView = 'route';
        void this.replan({ fit: true });
      }
    }
    if (this.q || (this.selected !== null && isMobile())) return;
    if (this.panelView === 'home' && panelChanged) this.renderHome();
    else if (this.panelView === 'route' && routesChanged) this.renderRoute();
    else this.updateSyncLine();
  }

  private syncText(s: SyncStatus): string {
    const unsent = store.unsent();
    switch (s) {
      case 'synced':
        return 'synced';
      case 'saving':
        return 'saving…';
      case 'offline':
        return `offline${unsent ? `: ${unsent} change${unsent === 1 ? '' : 's'} will sync` : ''}`;
      case 'local':
        return 'saved on this device (no server)';
      case 'signed-out':
        return 'signed out: reload to sign in';
      case 'error':
        return `can't reach the server${unsent ? `: ${unsent} change${unsent === 1 ? '' : 's'} waiting` : ''}`;
      default:
        return 'connecting…';
    }
  }

  private updateSyncLine() {
    const el = this.viewEl.querySelector('.sync-state');
    if (el) {
      el.textContent = ` · ${this.syncText(store.status)}`;
      el.className = `sync-state small ${store.status}`;
    }
  }

  // --- Own pins and import

  private openMyPin(id: string, focusLabel = false) {
    const pin = store.pin(id);
    if (!pin) return;
    this.closeDetail();
    const card = renderMyPin(
      id,
      {
        onRouteHere: (pid) => void this.routeHereStop(this.pinStop(pid)),
        onAddToRoute: (pid) => void this.addStopValue(this.pinStop(pid)),
        onDelete: (pid) => {
          const before = store.pin(pid);
          store.deletePin(pid);
          this.map.closePopup();
          if (before) toast(`Deleted “${before.label}”`, { label: 'Undo', run: () => store.savePin(before) });
        },
        onClose: () => this.map.closePopup(),
      },
      focusLabel,
    );
    this.map.openPopupAt(pin.x, pin.y, card);
  }

  private pinStop(id: string): Stop {
    const p = store.pin(id)!;
    return { id: null, x: p.x, y: p.y, name: p.label };
  }

  private showImport() {
    this.panelView = 'import';
    if (this.q) this.clearSearch();
    this.renderImportView();
    if (isMobile()) this.setSnap('full');
  }

  private renderImportView() {
    this.viewEl.replaceChildren(
      renderImport({
        data: this.data,
        isFound: (id) => store.isFound(id),
        onImport: (indexes) => {
          const ids = indexes.map((i) => this.data.pins.ids[i]!).filter((id) => !store.isFound(id));
          store.setFound(ids, true);
          this.panelView = 'home';
          this.renderHome();
          toast(`Marked ${ids.length} found`, { label: 'Undo', run: () => store.setFound(ids, false) });
        },
        onClose: () => {
          this.panelView = 'home';
          this.renderHome();
        },
      }),
    );
  }

  private renderHome() {
    const { pins } = this.data;
    const kinds = presentKinds(this.data);
    const total = new Map<string, number>();
    const found = new Map<string, number>();
    const foundIds = store.foundIds();
    for (let i = 0; i < pins.meta.count; i++) {
      const k = pins.meta.kinds[pins.kind[i]!]!;
      total.set(k, (total.get(k) ?? 0) + 1);
      if (foundIds.has(pins.ids[i]!)) found.set(k, (found.get(k) ?? 0) + 1);
    }

    const seg = <T extends string>(label: string, value: T, options: [T, string][], set: (v: T) => void) =>
      h(
        'div',
        { class: 'seg', role: 'radiogroup', 'aria-label': label },
        ...options.map(([v, text]) =>
          h(
            'button',
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(v === value),
              onclick: () => {
                set(v);
                this.applyFilters();
                this.renderHome();
              },
            },
            text,
          ),
        ),
      );

    const districtSelect = h(
      'select',
      { 'aria-label': 'District' },
      h('option', { value: '' }, 'All districts'),
      ...pins.meta.areas.map((a) => h('option', { value: a, selected: a === this.filters.district }, a)),
    );
    districtSelect.addEventListener('change', () => void this.setDistrict(districtSelect.value || null, true));

    const groups = new Map<string, typeof kinds>();
    for (const k of kinds) groups.set(k.group, [...(groups.get(k.group) ?? []), k]);

    const totalFound = [...found.values()].reduce((a, b) => a + b, 0);
    this.viewEl.replaceChildren(
      h(
        'button',
        { type: 'button', class: 'route-entry', onclick: () => this.showRoute() },
        h('span', { class: 'route-entry-icon', 'aria-hidden': 'true' }, '↝'),
        h(
          'span',
          null,
          this.stops.length ? `Route · ${this.stops.length} stop${this.stops.length === 1 ? '' : 's'}` : 'Plan a route',
        ),
        h(
          'span',
          { class: 'muted small' },
          this.plan && this.stops.length > 1
            ? fmtKm(this.plan.metres)
            : store.routes().length
              ? `${store.routes().length} saved`
              : '',
        ),
      ),
      h(
        'section',
        { class: 'progress' },
        h('strong', null, `${totalFound}`),
        h('span', null, ` of ${pins.meta.count} found`),
        h('span', { class: `sync-state small ${store.status}` }, ` · ${this.syncText(store.status)}`),
      ),
      h(
        'div',
        { class: 'row home-tools' },
        h(
          'button',
          {
            type: 'button',
            class: `chip${this.pickingPin ? ' is-on' : ''}`,
            'aria-pressed': String(this.pickingPin),
            onclick: () => {
              this.pickingPin = !this.pickingPin;
              if (this.pickingPin) {
                toast('Tap the map to drop your pin');
                if (isMobile()) this.setSnap('peek');
              }
              this.renderHome();
            },
          },
          `★ Drop a pin${store.pins().length ? ` (${store.pins().length})` : ''}`,
        ),
        h('button', { type: 'button', class: 'chip', onclick: () => this.showImport() }, '⇪ Import progress'),
      ),
      h(
        'section',
        { class: 'filter-block' },
        seg<FoundFilter>(
          'Found',
          this.filters.found,
          [
            ['all', 'All'],
            ['unfound', 'Not found'],
            ['found', 'Found'],
          ],
          (v) => (this.filters.found = v),
        ),
        seg<ConfidenceFilter>(
          'Confidence',
          this.filters.confidence,
          [
            ['all', 'All'],
            ['confirmed', 'Confirmed'],
            ['community', 'Unconfirmed'],
          ],
          (v) => (this.filters.confidence = v),
        ),
        h(
          'div',
          { class: 'row' },
          districtSelect,
          h(
            'button',
            {
              type: 'button',
              class: `chip${this.picking ? ' is-on' : ''}`,
              'aria-pressed': String(this.picking),
              onclick: () => {
                this.picking = !this.picking;
                if (this.picking) {
                  void this.ensureDistricts();
                  toast('Tap the map to pick a district');
                  if (isMobile()) this.setSnap('peek');
                }
                this.renderHome();
              },
            },
            '◎ Pick on map',
          ),
        ),
        h(
          'label',
          { class: 'toggle' },
          (() => {
            const cb = h('input', { type: 'checkbox', checked: this.filters.ultimate });
            cb.addEventListener('change', () => {
              this.filters.ultimate = cb.checked;
              this.applyFilters();
            });
            return cb;
          })(),
          ' Show Ultimate Edition-only',
        ),
      ),
      ...[...groups].map(([group, list]) => {
        const allOn = list.every((k) => this.filters.kinds.has(k.key));
        return h(
          'section',
          { class: 'group' },
          h(
            'header',
            null,
            h('h3', null, group),
            h(
              'button',
              {
                type: 'button',
                class: 'link-btn',
                onclick: () => {
                  for (const k of list) {
                    if (allOn) this.filters.kinds.delete(k.key);
                    else this.filters.kinds.add(k.key);
                  }
                  this.applyFilters();
                  this.renderHome();
                },
              },
              allOn ? 'Hide all' : 'Show all',
            ),
          ),
          h(
            'div',
            { class: 'chips' },
            ...list.map((k) => {
              const on = this.filters.kinds.has(k.key);
              return h(
                'button',
                {
                  type: 'button',
                  class: `chip kind${on ? ' is-on' : ''}`,
                  'aria-pressed': String(on),
                  style: `--c:${k.colour}`,
                  onclick: () => {
                    if (on) this.filters.kinds.delete(k.key);
                    else this.filters.kinds.add(k.key);
                    this.applyFilters();
                    this.renderHome();
                  },
                },
                h('span', { class: 'chip-icon', 'aria-hidden': 'true' }, k.icon),
                h('span', { class: 'chip-name' }, k.name),
                h('span', { class: 'chip-count' }, `${found.get(k.key) ?? 0}/${total.get(k.key) ?? 0}`),
              );
            }),
          ),
        );
      }),
      h(
        'button',
        {
          type: 'button',
          class: 'link-btn reset',
          onclick: () => {
            this.filters.kinds = defaultKinds(this.data);
            this.filters.found = 'all';
            this.filters.confidence = 'all';
            this.filters.ultimate = true;
            void this.setDistrict(null, false);
            this.applyFilters();
            this.renderHome();
          },
        },
        'Reset filters',
      ),
    );
  }

  private refreshCounts() {
    if (!this.q && this.selected === null && this.panelView === 'home') this.renderHome();
  }

  private async runSearch() {
    if (!this.q) {
      this.render();
      return;
    }
    const index = await loadIndex(this.data);
    const r = search(this.data, index, this.q);
    this.renderResults(r, index.names);
  }

  private renderResults(r: Results, names: string[]) {
    const { pins } = this.data;
    const section = (title: string, ...items: (HTMLElement | false)[]) =>
      h('section', { class: 'results-group' }, h('h3', null, title), ...items);
    const none = !r.districts.length && !r.kinds.length && !r.locations.length && !r.places.length;
    fill(
      this.viewEl,
      none && h('p', { class: 'muted empty' }, `Nothing matches “${this.q}”.`),
      r.districts.length > 0 &&
        section(
          'Districts',
          h(
            'div',
            { class: 'chips' },
            ...r.districts.map((d) =>
              h('button', { type: 'button', class: 'chip', onclick: () => void this.setDistrict(d, true) }, `◎ ${d}`),
            ),
          ),
        ),
      r.kinds.length > 0 &&
        section(
          'Categories',
          h(
            'div',
            { class: 'chips' },
            ...r.kinds.map((k) => {
              const c = categoryByKey.get(k);
              return h(
                'button',
                {
                  type: 'button',
                  class: 'chip kind is-on',
                  style: `--c:${c?.colour ?? '#888'}`,
                  onclick: () => {
                    this.filters.kinds = new Set([k]);
                    this.clearSearch();
                    this.applyFilters();
                    this.renderHome();
                    toast(`Showing only ${c?.name ?? k}`);
                  },
                },
                `${c?.icon ?? ''} ${c?.name ?? k}`,
              );
            }),
          ),
        ),
      r.locations.length > 0 &&
        section(
          'Locations',
          h(
            'ul',
            { class: 'result-list' },
            ...r.locations.map((i) => {
              const k = pins.meta.kinds[pins.kind[i]!]!;
              const c = categoryByKey.get(k);
              const area = pins.area[i]! === 255 ? '' : ` · ${pins.meta.areas[pins.area[i]!]}`;
              const found = store.isFound(pins.ids[i]!);
              const community = (pins.flags[i]! & PinFlag.community) !== 0;
              return h(
                'li',
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    class: `result${found ? ' is-found' : ''}`,
                    onclick: () => this.select(i, { fly: true, ensureVisible: true }),
                  },
                  h(
                    'span',
                    { class: 'result-icon', style: `--c:${c?.colour ?? '#888'}`, 'aria-hidden': 'true' },
                    c?.icon ?? '•',
                  ),
                  h(
                    'span',
                    { class: 'result-text' },
                    h('span', { class: 'result-name' }, names[i] ?? pins.ids[i]!),
                    h(
                      'span',
                      { class: 'result-meta' },
                      `${pins.meta.types[pins.type[i]!]}${area}${community ? ' · unconfirmed' : ''}`,
                    ),
                  ),
                  found && h('span', { class: 'result-check', 'aria-label': 'Found' }, '✓'),
                ),
                this.stops.length > 0 &&
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'mini-btn add-stop',
                      'aria-label': `Add ${names[i] ?? 'this'} to the route`,
                      title: 'Add to route',
                      onclick: () => void this.addStop(i),
                    },
                    '＋',
                  ),
              );
            }),
          ),
        ),
      r.places.length > 0 &&
        section(
          'Named places',
          h(
            'ul',
            { class: 'result-list' },
            ...r.places.map((p) =>
              h(
                'li',
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'result',
                    onclick: () => {
                      this.map.flyTo(p.x, p.y, 5);
                      if (isMobile()) this.setSnap('peek');
                    },
                  },
                  h('span', { class: 'result-icon', 'aria-hidden': 'true' }, '◆'),
                  h(
                    'span',
                    { class: 'result-text' },
                    h('span', { class: 'result-name' }, p.n),
                    h('span', { class: 'result-meta' }, p.a),
                  ),
                ),
              ),
            ),
          ),
        ),
    );
    this.scroller.scrollTop = 0;
  }

  private clearSearch() {
    this.q = '';
    this.input.value = '';
    this.syncUrl();
  }

  // --- Selection

  private select(i: number, opts: { fly: boolean; ensureVisible?: boolean }) {
    const { pins } = this.data;
    if (opts.ensureVisible) {
      const kind = pins.meta.kinds[pins.kind[i]!]!;
      if (!this.filters.kinds.has(kind) || this.filters.found !== 'all' || this.filters.district) {
        this.filters.kinds.add(kind);
        this.applyFilters();
      }
    }
    this.selected = i;
    this.map.select([i, ...this.highlighted]);
    if (opts.fly) this.map.flyTo(this.data.x[i]!, this.data.y[i]!, 5);
    if (isMobile()) {
      this.map.closePopup();
      this.renderMobileDetail();
      this.setSnap('half');
    } else {
      const card = renderDetail(this.data, i, this.detailActions());
      const popup = this.map.openPopup(i, card);
      popup.on('close', () => {
        if (this.selected === i) {
          this.selected = null;
          this.map.select(this.highlighted);
          this.syncUrl();
        }
      });
    }
    this.syncUrl();
  }

  private renderMobileDetail() {
    if (this.selected === null) return;
    const card = renderDetail(this.data, this.selected, this.detailActions());
    this.viewEl.replaceChildren(card);
    this.scroller.scrollTop = 0;
  }

  private closeDetail() {
    if (this.selected === null) return;
    this.selected = null;
    this.map.closePopup();
    this.map.select(this.highlighted);
    this.syncUrl();
    if (isMobile()) {
      this.setSnap('peek');
      this.render();
    }
  }

  private onFoundChange(i: number, found: boolean) {
    this.seen.found = store.versions.found; // drawn just below, no full redraw needed
    this.map.setFound(i, found);
    if (this.filters.found !== 'all') this.applyFilters();
    toast(found ? 'Marked found' : 'Marked not found', {
      label: 'Undo',
      run: () => {
        store.setFound([this.data.pins.ids[i]!], !found);
        this.map.setFound(i, !found);
        if (this.filters.found !== 'all') this.applyFilters();
        if (this.selected === i) this.select(i, { fly: false });
      },
    });
  }

  private onBackground(x: number, y: number) {
    if (this.pickingPin) {
      this.pickingPin = false;
      const pin = store.savePin({ x, y, label: `My pin ${store.pins().length + 1}` });
      this.seen.pins = store.versions.pins;
      this.map.setMyPins(store.pins());
      if (this.panelView === 'home') this.renderHome();
      this.openMyPin(pin.id, true);
      return;
    }
    if (this.pickingPoint) {
      this.pickingPoint = false;
      this.pointCount++;
      const stop: Stop = { id: null, x, y, name: `Map point ${this.pointCount}` };
      // A point dropped while only a destination exists becomes the start.
      if (this.stops.length === 1 && this.startWanted) this.stops.unshift(stop);
      else this.stops.push(stop);
      this.startWanted = false;
      this.showRoute();
      void this.replan({ fit: false });
      return;
    }
    if (this.picking) {
      this.picking = false;
      const name = districtAt(x, y, this.districts);
      if (name) void this.setDistrict(name, true);
      else toast('That spot is outside the named districts');
      this.renderHome();
      return;
    }
    this.closeDetail();
  }

  // --- Routes

  /** Set by "Route here" with no route yet: the next map point is the start. */
  private startWanted = false;

  private detailActions() {
    return {
      onFoundChange: (j: number, f: boolean) => this.onFoundChange(j, f),
      onClose: () => this.closeDetail(),
      onRouteHere: (j: number) => void this.routeHere(j),
      onAddToRoute: (j: number) => void this.addStop(j),
      routeStops: () => this.stops.length,
    };
  }

  private async stopFor(i: number): Promise<Stop> {
    const d = await loadDetail(this.data, i);
    const { pins } = this.data;
    return {
      id: pins.ids[i]!,
      x: this.data.x[i]!,
      y: this.data.y[i]!,
      name: d?.name ?? pins.meta.types[pins.type[i]!]!,
    };
  }

  private async routeHere(i: number) {
    this.closeDetail();
    await this.routeHereStop(await this.stopFor(i));
  }

  private async routeHereStop(dest: Stop) {
    this.map.closePopup();
    if (this.stops.length && (this.stops[0]!.id !== dest.id || this.stops[0]!.name !== dest.name)) {
      // Keep the current start, go straight here.
      this.stops = [this.stops[0]!, dest];
    } else {
      this.stops = [dest];
      this.startWanted = true;
      this.pickingPoint = true;
      toast('Now pick a start: tap the map, or add a place with “Add to route”');
    }
    this.showRoute();
    await this.replan({ fit: this.stops.length > 1 });
  }

  private async addStop(i: number) {
    if (this.selected === i) this.closeDetail();
    await this.addStopValue(await this.stopFor(i));
  }

  private async addStopValue(stop: Stop) {
    if (this.stops.some((s) => (stop.id ? s.id === stop.id : s.x === stop.x && s.y === stop.y))) {
      toast(`${stop.name} is already on the route`);
      return;
    }
    this.map.closePopup();
    this.stops.push(stop);
    this.startWanted = false;
    if (this.q) this.clearSearch();
    toast(`Added ${stop.name} as stop ${this.stops.length}`);
    this.showRoute();
    await this.replan({ fit: false });
  }

  private showRoute() {
    this.panelView = 'route';
    if (this.q) this.clearSearch();
    if (!(this.selected !== null && isMobile())) this.renderRoute();
    if (isMobile() && this.snap === 'peek') this.setSnap('half');
  }

  private renderRoute() {
    this.viewEl.replaceChildren(
      renderRoutePanel({
        stops: this.stops,
        mode: this.mode,
        plan: this.plan,
        busy: this.planning,
        error: this.planError,
        keepStart: this.keepStart,
        keepEnd: this.keepEnd,
        pickingPoint: this.pickingPoint,
        onMode: (m) => {
          this.mode = m;
          void this.replan({ fit: false });
        },
        onRemove: (i) => {
          this.stops.splice(i, 1);
          void this.replan({ fit: false });
        },
        onMove: (from, to) => {
          const [s] = this.stops.splice(from, 1);
          this.stops.splice(to, 0, s!);
          void this.replan({ fit: false });
        },
        onKeep: (a, b) => {
          this.keepStart = a;
          this.keepEnd = b;
          this.renderRoute();
        },
        onOptimise: () => void this.replan({ fit: false, optimise: true }),
        onAddPoint: () => {
          this.pickingPoint = !this.pickingPoint;
          if (this.pickingPoint) {
            toast('Tap the map to drop a stop');
            if (isMobile()) this.setSnap('peek');
          }
          this.renderRoute();
        },
        onFocusStop: (i) => {
          const s = this.stops[i]!;
          this.map.flyTo(s.x, s.y, 5);
          if (isMobile()) this.setSnap('peek');
        },
        onStep: (x, y) => {
          this.map.flyTo(x, y, 5.5);
          if (isMobile()) this.setSnap('peek');
        },
        onSave: (name) => {
          const r = store.saveRoute(name, this.stops, this.mode);
          toast(`Saved “${r.name}”`);
          this.renderRoute();
        },
        onOpenSaved: (r) => {
          this.stops = r.stops.map((s) => ({ ...s }));
          this.mode = r.mode;
          void this.replan({ fit: true });
        },
        onDeleteSaved: (id) => {
          const r = store.routes().find((x) => x.id === id);
          store.deleteRoute(id);
          this.renderRoute();
          if (r)
            toast(`Deleted “${r.name}”`, {
              label: 'Undo',
              run: () => {
                store.saveRoute(r.name, r.stops, r.mode, r.id);
                this.renderRoute();
              },
            });
        },
        onCopyLink: () => {
          const qs = new URLSearchParams({ stops: encodeStops(this.stops) });
          if (this.mode !== 'drive') qs.set('mode', this.mode);
          const link = `${location.origin}/?${qs.toString().replace(/%2C/g, ',').replace(/%3A/g, ':')}`;
          void navigator.clipboard.writeText(link).then(
            () => toast('Route link copied'),
            () => toast(link),
          );
        },
        onClear: () => {
          const before = this.stops;
          this.stops = [];
          this.plan = null;
          this.pickingPoint = false;
          void this.replan({ fit: false });
          toast('Route cleared', {
            label: 'Undo',
            run: () => {
              this.stops = before;
              void this.replan({ fit: false });
            },
          });
        },
        onClose: () => {
          this.panelView = 'home';
          this.pickingPoint = false;
          this.renderHome();
        },
      }),
    );
  }

  /** Re-plan after any change to the stops or mode, redraw, and update the panel and link. */
  private async replan(opts: { fit: boolean; optimise?: boolean }) {
    this.planError = null;
    this.syncUrl();
    if (this.stops.length < 2) {
      this.plan = null;
      this.map.setRoute(null, this.stops);
      if (this.panelView === 'route') this.render();
      return;
    }
    this.planning = true;
    if (this.panelView === 'route') this.render();
    try {
      const result = await planRoute(
        this.stops,
        this.mode,
        opts.optimise ? { fixedStart: this.keepStart, fixedEnd: this.keepEnd } : undefined,
      );
      if (!result) return; // a newer request replaced this one
      if (result.order) {
        const before = this.plan?.seconds;
        this.stops = result.order.map((i) => this.stops[i]!);
        toast(
          before && result.seconds < before - 5
            ? `Reordered: about ${fmtDuration(before - result.seconds)} quicker`
            : 'This order is already the quickest one found',
        );
      }
      this.plan = result;
      this.map.setRoute(result, this.stops);
      if (opts.fit) {
        const pts = result.legs.flatMap((l) => l.line);
        this.map.fit(pts.length ? pts : this.stops.map((s) => [s.x, s.y]), this.padding(), 5.5);
      }
    } catch (err) {
      this.planError = `Couldn't plan the route: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.planning = false;
      this.syncUrl();
      if (this.panelView === 'route') this.render();
    }
  }

  // --- Filters

  private async ensureDistricts() {
    if (!this.districts.length) this.districts = await loadDistricts();
  }

  private async setDistrict(name: string | null, fit: boolean) {
    this.filters.district = name;
    this.applyFilters();
    await this.ensureDistricts();
    const d = name ? (this.districts.find((x) => x.name === name) ?? null) : null;
    this.map.showDistrict(d);
    if (d && fit) {
      this.map.fit(d.rings.flat(), this.padding(), 4.5);
      if (isMobile()) this.setSnap('peek');
    }
    if (this.q) this.clearSearch();
    this.renderHome();
  }

  private applyFilters() {
    const visible = visibleIndexes(this.data, this.filters);
    const foundIdx = new Set<number>();
    for (const id of store.foundIds()) {
      const i = this.data.index.get(id);
      if (i !== undefined) foundIdx.add(i);
    }
    this.map.setVisible(visible, foundIdx);
    this.syncUrl();
  }

  private syncUrl = debounce(() => {
    writeUrl(this.data, {
      id: this.selected === null ? null : this.data.pins.ids[this.selected]!,
      ids: this.highlighted.map((i) => this.data.pins.ids[i]!),
      q: this.q,
      view: this.selected === null ? this.view : null,
      filters: this.filters,
      style: this.style,
      route: this.stops.length ? { stops: encodeStops(this.stops), mode: this.mode } : null,
    });
  }, 250);
}

function fmtKm(metres: number): string {
  return metres < 950 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
}
