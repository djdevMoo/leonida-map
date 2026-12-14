/** The route view in the side panel / bottom sheet: stops, mode, best order, distance and time, steps, saving. */
import { fmtDuration, fmtMetres } from '../../shared/route.ts';
import { h } from './dom.ts';
import { MODES, type Mode, type Plan, type SavedRoute, type Stop } from './routing.ts';
import { store } from './store.ts';

export interface RoutePanelProps {
  stops: Stop[];
  mode: Mode;
  plan: Plan | null;
  busy: boolean;
  error: string | null;
  keepStart: boolean;
  keepEnd: boolean;
  pickingPoint: boolean;
  onMode(m: Mode): void;
  onRemove(i: number): void;
  onMove(from: number, to: number): void;
  onKeep(start: boolean, end: boolean): void;
  onOptimise(): void;
  onAddPoint(): void;
  onFocusStop(i: number): void;
  onStep(x: number, y: number): void;
  onSave(name: string): void;
  onOpenSaved(r: SavedRoute): void;
  onDeleteSaved(id: string): void;
  onCopyLink(): void;
  onClear(): void;
  onClose(): void;
}

export function renderRoutePanel(p: RoutePanelProps): HTMLElement {
  const n = p.stops.length;
  const list = h(
    'ol',
    { class: 'stops', 'aria-label': 'Stops' },
    ...p.stops.map((s, i) => {
      const leg = p.plan?.legs[i];
      const handle = h('span', { class: 'stop-handle', 'aria-hidden': 'true', title: 'Drag to reorder' }, '⠿');
      const li = h(
        'li',
        { class: 'stop' },
        handle,
        h('span', { class: `stop-n${i === n - 1 && n > 1 ? ' is-last' : ''}` }, String(i + 1)),
        h(
          'button',
          { type: 'button', class: 'stop-name', onclick: () => p.onFocusStop(i) },
          h('span', null, s.name),
          leg &&
            h(
              'span',
              { class: 'stop-leg' },
              `${fmtMetres(leg.metres)} · ${fmtDuration(leg.seconds)} to the next stop${p.mode !== 'foot' && (leg.walkEnd || leg.walkStart) ? ' (with a walk)' : ''}${leg.unreachable ? ' · no road link' : ''}`,
            ),
        ),
        h(
          'span',
          { class: 'stop-move' },
          h(
            'button',
            {
              type: 'button',
              class: 'mini-btn',
              'aria-label': `Move ${s.name} up`,
              disabled: i === 0,
              onclick: () => p.onMove(i, i - 1),
            },
            '↑',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'mini-btn',
              'aria-label': `Move ${s.name} down`,
              disabled: i === n - 1,
              onclick: () => p.onMove(i, i + 1),
            },
            '↓',
          ),
          h(
            'button',
            { type: 'button', class: 'mini-btn', 'aria-label': `Remove ${s.name}`, onclick: () => p.onRemove(i) },
            '✕',
          ),
        ),
      );
      dragToReorder(handle, li, i, p.onMove);
      return li;
    }),
  );

  const modeSeg = h(
    'div',
    { class: 'seg', role: 'radiogroup', 'aria-label': 'Travel mode' },
    ...MODES.map(([m, label]) =>
      h(
        'button',
        { type: 'button', role: 'radio', 'aria-checked': String(m === p.mode), onclick: () => p.onMode(m) },
        label,
      ),
    ),
  );

  const keep = (label: string, checked: boolean, set: (v: boolean) => void) => {
    const cb = h('input', { type: 'checkbox', checked });
    cb.addEventListener('change', () => set(cb.checked));
    return h('label', { class: 'toggle' }, cb, ` ${label}`);
  };

  const summary = p.error
    ? h('p', { class: 'route-summary error' }, p.error)
    : p.plan && n > 1
      ? h(
          'p',
          { class: 'route-summary', 'data-seconds': Math.round(p.plan.seconds) },
          h('strong', null, fmtMetres(p.plan.metres)),
          ` · about ${fmtDuration(p.plan.seconds)}`,
          h('span', { class: 'muted small' }, p.mode === 'foot' ? ' on foot' : ' driving'),
        )
      : h(
          'p',
          { class: 'muted route-hint' },
          n === 0
            ? 'Add stops: open a location and tap “Route here” or “Add to route”, or drop a point on the map.'
            : 'Add one more stop (a location, or a point on the map) to see the route.',
        );

  const steps =
    p.plan && n > 1
      ? h(
          'section',
          { class: 'route-steps' },
          h('h3', null, 'Directions'),
          ...p.plan.legs.map((leg, i) =>
            h(
              'details',
              { open: p.plan!.legs.length <= 2 },
              h(
                'summary',
                null,
                `${p.stops[i]?.name ?? i + 1} → ${p.stops[i + 1]?.name ?? i + 2}`,
                h('span', { class: 'muted small' }, ` · ${fmtMetres(leg.metres)}`),
              ),
              h(
                'ol',
                { class: 'step-list' },
                ...leg.steps.map((st) =>
                  h(
                    'li',
                    null,
                    h(
                      'button',
                      { type: 'button', class: `step step-${st.kind}`, onclick: () => p.onStep(st.x, st.y) },
                      st.text,
                    ),
                  ),
                ),
              ),
            ),
          ),
        )
      : null;

  const saveForm = h('form', { class: 'save-route' });
  const nameInput = h('input', {
    type: 'text',
    placeholder: 'Name this route',
    'aria-label': 'Route name',
    maxlength: 60,
  });
  saveForm.append(nameInput, h('button', { type: 'submit', class: 'chip', disabled: n < 2 }, 'Save'));
  saveForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = nameInput.value.trim() || defaultName(p.stops);
    p.onSave(name);
  });

  const saved = store.routes();
  return h(
    'section',
    { class: 'route' },
    h(
      'header',
      { class: 'route-head' },
      h('h2', null, 'Route'),
      h('button', { type: 'button', class: 'link-btn', onclick: () => p.onClose() }, '← Filters'),
    ),
    modeSeg,
    list,
    h(
      'div',
      { class: 'row route-tools' },
      h(
        'button',
        {
          type: 'button',
          class: `chip${p.pickingPoint ? ' is-on' : ''}`,
          'aria-pressed': String(p.pickingPoint),
          onclick: () => p.onAddPoint(),
        },
        '◎ Add map point',
      ),
      h(
        'button',
        { type: 'button', class: 'chip', disabled: n < 3 || p.busy, onclick: () => p.onOptimise() },
        '⇅ Best order',
      ),
    ),
    n >= 3 &&
      h(
        'div',
        { class: 'row keep' },
        keep('Keep first stop', p.keepStart, (v) => p.onKeep(v, p.keepEnd)),
        keep('Keep last stop', p.keepEnd, (v) => p.onKeep(p.keepStart, v)),
      ),
    summary,
    p.busy && h('p', { class: 'muted small' }, 'Working out the route…'),
    steps,
    n > 0 &&
      h(
        'div',
        { class: 'route-actions' },
        saveForm,
        h(
          'div',
          { class: 'row' },
          h('button', { type: 'button', class: 'chip', disabled: n < 1, onclick: () => p.onCopyLink() }, 'Copy link'),
          h('button', { type: 'button', class: 'link-btn danger', onclick: () => p.onClear() }, 'Clear route'),
        ),
      ),
    saved.length > 0 &&
      h(
        'section',
        { class: 'saved-routes' },
        h('h3', null, 'Saved routes'),
        h(
          'ul',
          { class: 'result-list' },
          ...saved.map((r) =>
            h(
              'li',
              { class: 'saved' },
              h(
                'button',
                { type: 'button', class: 'result', onclick: () => p.onOpenSaved(r) },
                h(
                  'span',
                  { class: 'result-text' },
                  h('span', { class: 'result-name' }, r.name),
                  h(
                    'span',
                    { class: 'result-meta' },
                    `${r.stops.length} stops · ${MODES.find(([m]) => m === r.mode)?.[1]}`,
                  ),
                ),
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'mini-btn',
                  'aria-label': `Delete ${r.name}`,
                  onclick: () => p.onDeleteSaved(r.id),
                },
                '✕',
              ),
            ),
          ),
        ),
      ),
  );
}

function defaultName(stops: Stop[]): string {
  return stops.length ? `${stops[0]!.name} → ${stops[stops.length - 1]!.name}` : 'Route';
}

/** Pointer drag on the handle; works with touch and mouse. Drops onto the row under the pointer. */
function dragToReorder(handle: HTMLElement, li: HTMLElement, from: number, onMove: (a: number, b: number) => void) {
  let startY = 0;
  let active = false;
  handle.addEventListener('pointerdown', (e) => {
    active = true;
    startY = e.clientY;
    handle.setPointerCapture(e.pointerId);
    li.classList.add('dragging');
    e.preventDefault();
  });
  handle.addEventListener('pointermove', (e) => {
    if (active) li.style.transform = `translateY(${e.clientY - startY}px)`;
  });
  const end = (e: PointerEvent) => {
    if (!active) return;
    active = false;
    li.classList.remove('dragging');
    li.style.transform = '';
    const rows = [...(li.parentElement?.children ?? [])] as HTMLElement[];
    let to = rows.findIndex((r) => {
      const b = r.getBoundingClientRect();
      return e.clientY < b.top + b.height / 2;
    });
    if (to < 0) to = rows.length - 1;
    else if (to > from) to -= 1;
    if (to !== from) onMove(from, to);
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}
