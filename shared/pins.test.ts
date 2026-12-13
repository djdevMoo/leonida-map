import { describe, expect, it } from 'vitest';
import { QUANT_MAX_ERROR } from './coords.ts';
import { NO_AREA, NO_ICON, PinFlag, decodePins, detailChunk, encodePins, pinX, pinY, type PinInput } from './pins.ts';

const input: PinInput[] = [
  {
    id: 'nightclub-002',
    x: 312.8,
    y: 400.1,
    kind: 'food',
    type: 'Nightclub',
    area: 'Port Gellhorn',
    icon: 'nightclub',
    flags: PinFlag.community | PinFlag.ultimate,
  },
  { id: 'safehouse-003', x: 344.7, y: 403.8, kind: 'safehouse', type: 'Safehouse', area: null, icon: null, flags: 0 },
  {
    id: 'card-x',
    x: 1024,
    y: 0,
    kind: 'card',
    type: 'Card',
    area: 'Vice City',
    icon: 'collectible-card',
    flags: PinFlag.ultimate,
  },
];

describe('pins.bin', () => {
  it('round-trips ids, tables, flags and coordinates', () => {
    const pins = decodePins(encodePins(input, 64));
    expect(pins.meta.count).toBe(3);
    expect(pins.meta.chunk).toBe(64);
    expect(pins.ids).toEqual(input.map((p) => p.id));
    input.forEach((p, i) => {
      expect(pins.meta.kinds[pins.kind[i]!]).toBe(p.kind);
      expect(pins.meta.types[pins.type[i]!]).toBe(p.type);
      expect(pins.area[i] === NO_AREA ? null : pins.meta.areas[pins.area[i]!]).toBe(p.area);
      expect(pins.icon[i] === NO_ICON ? null : pins.meta.icons[pins.icon[i]!]).toBe(p.icon);
      expect(pins.flags[i]).toBe(p.flags);
      expect(Math.abs(pinX(pins, i) - p.x)).toBeLessThanOrEqual(QUANT_MAX_ERROR + 1e-9);
      expect(Math.abs(pinY(pins, i) - p.y)).toBeLessThanOrEqual(QUANT_MAX_ERROR + 1e-9);
    });
  });

  it('decodes from an offset view of a larger buffer', () => {
    const bytes = encodePins(input, 64);
    const bigger = new Uint8Array(bytes.length + 3);
    bigger.set(bytes, 3);
    expect(decodePins(bigger.subarray(3)).ids).toEqual(input.map((p) => p.id));
  });

  it('rejects other files', () => {
    expect(() => decodePins(new TextEncoder().encode('nope, not pins'))).toThrow();
  });

  it('names detail chunks by grid cell', () => {
    expect(detailChunk(312.8, 400.1, 64)).toBe('4_6');
    expect(detailChunk(0, 0, 64)).toBe('0_0');
  });
});
