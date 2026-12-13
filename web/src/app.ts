import { districtAt, type District } from '../../shared/geo.ts';
import { PinFlag } from '../../shared/pins.ts';
import { categoryByKey, loadDistricts, loadPins, type Data } from './data.ts';
import { renderDetail } from './detail.ts';
import { debounce, fill, h, toast } from './dom.ts';
import type { LeonidaMap, MapStyle } from './map.ts';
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
import { store } from './store.ts';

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
      if (url.ids.length) {
        this.highlighted = url.ids.map((id) => data.index.get(id)!);
        this.map.select(this.highlighted);
      }
      if (url.id) this.select(data.index.get(url.id)!, { fly: true });
      if (this.filters.district) {
        await this.ensureDistricts();
        const d = this.districts.find((x) => x.name === this.filters.district);
        this.map.showDistrict(d ?? null);
        if (d && !url.view && !linked.length) this.map.fit(d.rings.flat(), this.padding());
      }
      document.body.classList.add('map-ready');
    });

    store.subscribe(() => this.refreshCounts());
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
    else this.renderHome();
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
        'section',
        { class: 'progress' },
        h('strong', null, `${totalFound}`),
        h('span', null, ` of ${pins.meta.count} found`),
        h('span', { class: 'muted small' }, ' · saved on this device until sync arrives'),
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
    if (!this.q && this.selected === null) this.renderHome();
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
      const card = renderDetail(this.data, i, {
        onFoundChange: (j, f) => this.onFoundChange(j, f),
        onClose: () => this.closeDetail(),
      });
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
    const card = renderDetail(this.data, this.selected, {
      onFoundChange: (j, f) => this.onFoundChange(j, f),
      onClose: () => this.closeDetail(),
    });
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
    });
  }, 250);
}
