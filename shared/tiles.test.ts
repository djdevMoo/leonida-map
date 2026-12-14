import { describe, expect, it } from 'vitest';
import { PART_BYTES, archiveBase, partCount, partPath, partsFor } from './tiles.ts';

describe('split tile archives', () => {
  const total = 57_120_645; // the night archive

  it('names parts by style and hash', () => {
    expect(partPath(archiveBase('night', '5001d8857ddd0309'), 2)).toBe('/tiles/leonida-night-5001d885/2.bin');
    expect(partCount(total)).toBe(872);
    expect(partCount(PART_BYTES)).toBe(1);
  });

  it('maps a range inside one part', () => {
    expect(partsFor(100, 16_384, total)).toEqual([{ part: 0, start: 100, end: 16_483 }]);
    expect(partsFor(PART_BYTES + 5, 10, total)).toEqual([{ part: 1, start: 5, end: 14 }]);
  });

  it('splits a range across a part boundary', () => {
    expect(partsFor(PART_BYTES - 4, 10, total)).toEqual([
      { part: 0, start: PART_BYTES - 4, end: PART_BYTES - 1 },
      { part: 1, start: 0, end: 5 },
    ]);
  });

  it('stops at the end of the archive', () => {
    const last = partCount(total) - 1;
    expect(partsFor(total - 3, 100, total)).toEqual([
      { part: last, start: total - 3 - last * PART_BYTES, end: total - 1 - last * PART_BYTES },
    ]);
  });
});
