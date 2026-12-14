import { PinFlag } from '../../shared/pins.ts';
import { categoryByKey, loadDetail, type Data, type Detail } from './data.ts';
import { fill as fillEl, h, toast } from './dom.ts';
import { store } from './store.ts';

export interface DetailActions {
  onFoundChange(i: number, found: boolean): void;
  onClose(): void;
  /** Start a route that ends here. */
  onRouteHere(i: number): void;
  /** Add this place as the next stop of the current route. */
  onAddToRoute(i: number): void;
  /** Whether a route is being planned (changes the second button's wording). */
  routeStops(): number;
}

function shareLink(id: string): string {
  return `${location.origin}/?id=${encodeURIComponent(id)}`;
}

/** The location card used in the desktop popup and the phone sheet. Fills in once its detail chunk loads. */
export function renderDetail(data: Data, i: number, actions: DetailActions): HTMLElement {
  const { pins } = data;
  const id = pins.ids[i]!;
  const kind = pins.meta.kinds[pins.kind[i]!]!;
  const cat = categoryByKey.get(kind);
  const community = (pins.flags[i]! & PinFlag.community) !== 0;
  const ultimate = (pins.flags[i]! & PinFlag.ultimate) !== 0;

  const body = h('div', { class: 'detail-body' }, h('p', { class: 'muted' }, 'Loading…'));
  const foundBtn = h('button', { type: 'button', class: 'found-btn' });
  const paintFound = () => {
    const f = store.isFound(id);
    foundBtn.textContent = f ? '✓ Found' : 'Mark found';
    foundBtn.classList.toggle('is-found', f);
    foundBtn.setAttribute('aria-pressed', String(f));
  };
  foundBtn.addEventListener('click', () => {
    const next = !store.isFound(id);
    store.setFound([id], next);
    paintFound();
    actions.onFoundChange(i, next);
  });
  paintFound();

  const note = h('textarea', { class: 'note', rows: 2, placeholder: 'Your note…', 'aria-label': 'Note' });
  note.value = store.note(id);
  // Straight to the store on every keystroke: it keeps one pending change per note and batches what it sends.
  note.addEventListener('input', () => store.setNote(id, note.value));

  const card = h(
    'article',
    { class: 'detail', 'data-id': id },
    h(
      'header',
      null,
      h(
        'div',
        { class: 'detail-kicker' },
        h('span', { class: 'swatch', style: `background:${cat?.colour ?? '#888'}` }),
        `${cat?.icon ?? ''} ${pins.meta.types[pins.type[i]!]}`,
      ),
      h(
        'button',
        { type: 'button', class: 'icon-btn detail-close', 'aria-label': 'Close', onclick: () => actions.onClose() },
        '✕',
      ),
    ),
    h('h2', null, ''),
    h(
      'div',
      { class: 'badges' },
      community &&
        h('span', { class: 'badge badge-community', title: 'Community-reported, not yet confirmed' }, 'Unconfirmed'),
      ultimate && h('span', { class: 'badge badge-ultimate' }, 'Ultimate Edition'),
    ),
    body,
    h('div', { class: 'detail-actions' }, foundBtn),
    h(
      'div',
      { class: 'detail-route' },
      h('button', { type: 'button', class: 'route-btn', onclick: () => actions.onRouteHere(i) }, '↗ Route here'),
      h(
        'button',
        { type: 'button', class: 'route-btn', onclick: () => actions.onAddToRoute(i) },
        actions.routeStops() ? `＋ Add as stop ${actions.routeStops() + 1}` : '＋ Add to route',
      ),
    ),
    note,
    h(
      'footer',
      { class: 'detail-foot' },
      h('span', { class: 'coords' }, `x ${data.x[i]!.toFixed(1)}, y ${data.y[i]!.toFixed(1)}`),
      h(
        'button',
        {
          type: 'button',
          class: 'link-btn',
          onclick: () => {
            void navigator.clipboard?.writeText(shareLink(id)).then(() => toast('Link copied'));
          },
        },
        'Copy link',
      ),
    ),
  );
  (card.querySelector('h2') as HTMLElement).textContent = '…';

  void loadDetail(data, i).then((d) => fill(card, body, d));
  return card;
}

function fill(card: HTMLElement, body: HTMLElement, d: Detail | undefined) {
  if (!d) {
    body.replaceChildren(h('p', { class: 'muted' }, 'Details unavailable.'));
    return;
  }
  (card.querySelector('h2') as HTMLElement).textContent = d.name;
  const area = d.area ? `${d.area}${d.area_guessed ? ' (from district outline)' : ''}` : 'Outside the named districts';
  const rows = d.facts ?? [];
  fillEl(
    body,
    h('p', { class: 'area' }, area),
    d.summary && h('p', { class: 'summary' }, d.summary),
    rows.length > 0 && h('dl', { class: 'facts' }, ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
    d.confidence === 'community' &&
      h(
        'p',
        { class: 'muted small' },
        'Unconfirmed: reported by the community and not yet checked in game.',
        ...(d.sources?.length
          ? [
              ' Sources: ',
              ...d.sources.flatMap((u, j) => [
                j ? ', ' : '',
                h('a', { href: u, target: '_blank', rel: 'noopener' }, `[${j + 1}]`),
              ]),
            ]
          : []),
      ),
    d.note && h('p', { class: 'muted small' }, `Correction: ${d.note}`),
  );
}
