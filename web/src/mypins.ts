/** The card for one of the user's own pins: label, note, route buttons and delete. Saves as you type. */
import { h } from './dom.ts';
import { store } from './store.ts';

export interface MyPinActions {
  onRouteHere(id: string): void;
  onAddToRoute(id: string): void;
  onDelete(id: string): void;
  onClose(): void;
}

export function renderMyPin(id: string, actions: MyPinActions, focusLabel = false): HTMLElement {
  const pin = store.pin(id)!;
  const label = h('input', {
    type: 'text',
    class: 'mypin-label',
    value: pin.label,
    maxlength: 80,
    'aria-label': 'Pin name',
  });
  const note = h('textarea', { class: 'note', rows: 2, placeholder: 'Your note…', 'aria-label': 'Note' });
  note.value = pin.note;
  const save = () => {
    const now = store.pin(id);
    if (now) store.savePin({ ...now, label: label.value, note: note.value });
  };
  label.addEventListener('input', save);
  note.addEventListener('input', save);
  if (focusLabel)
    requestAnimationFrame(() => {
      label.focus();
      label.select();
    });

  return h(
    'article',
    { class: 'detail mypin', 'data-pin': id },
    h(
      'header',
      null,
      h('div', { class: 'detail-kicker' }, h('span', { class: 'swatch', style: 'background:#ffd166' }), '★ My pin'),
      h(
        'button',
        { type: 'button', class: 'icon-btn detail-close', 'aria-label': 'Close', onclick: () => actions.onClose() },
        '✕',
      ),
    ),
    label,
    note,
    h(
      'div',
      { class: 'detail-route' },
      h('button', { type: 'button', class: 'route-btn', onclick: () => actions.onRouteHere(id) }, '↗ Route here'),
      h('button', { type: 'button', class: 'route-btn', onclick: () => actions.onAddToRoute(id) }, '＋ Add to route'),
    ),
    h(
      'div',
      { class: 'detail-foot' },
      h('span', { class: 'muted small' }, `x ${pin.x.toFixed(1)}, y ${pin.y.toFixed(1)}`),
      h('button', { type: 'button', class: 'link-btn danger', onclick: () => actions.onDelete(id) }, 'Delete pin'),
    ),
  );
}
