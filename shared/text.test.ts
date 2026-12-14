import { describe, expect, it } from 'vitest';
import { normalise, tokens } from './text.ts';

describe('text', () => {
  it('normalises case, accents, apostrophes and punctuation', () => {
    expect(normalise("Jesús de Fuente's  CARD: (Gold)")).toBe('jesus de fuentes card gold');
  });

  it('tokenises into distinct words without stop words', () => {
    expect(tokens('The card is on the radio tower, on the tower')).toEqual(['card', 'radio', 'tower']);
  });
});
