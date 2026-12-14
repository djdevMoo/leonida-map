/** Text normalisation shared by the search index builder and the search box, so both tokenise the same way. */

const STOP = new Set(
  'a an and are as at be by for from has have in into is it its of on or that the this to was were with near next behind inside under over top up one'.split(
    ' ',
  ),
);

export function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Distinct search tokens: normalised words of 2+ characters, minus common stop words. */
export function tokens(text: string): string[] {
  const out = new Set<string>();
  for (const w of normalise(text).split(' ')) if (w.length >= 2 && !STOP.has(w)) out.add(w);
  return [...out];
}
