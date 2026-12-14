import { describe, expect, it } from 'vitest';
import { pickIcons, slug } from './icons.ts';

describe('slug', () => {
  it('kebab-cases type names', () => {
    expect(slug('Pay ’n’ Spray')).toBe('pay-n-spray');
    expect(slug('Under the bridge')).toBe('under-the-bridge');
  });
});

describe('pickIcons', () => {
  const available = new Set(['nightclub', 'collectible-card', 'basketball', 'safe']);

  it('prefers the type’s own icon, then a stand-in, then the kind’s usual icon, then none', () => {
    const r = pickIcons(
      [
        { kind: 'food', type: 'Nightclub' },
        { kind: 'card', type: 'Delights card' },
        { kind: 'hoop', type: 'Basketball hoop' },
        { kind: 'food', type: 'Cabaret' },
        { kind: 'flamingo', type: 'Cocaine Flamingo' },
      ],
      available,
    );
    expect(r.icons).toEqual(['nightclub', 'collectible-card', 'basketball', 'nightclub', null]);
    expect([r.direct, r.standIn, r.byKind, r.none]).toEqual([1, 2, 1, 1]);
  });
});
