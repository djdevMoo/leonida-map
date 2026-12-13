/**
 * Picks a pin icon (data/upstream/icons/pins/<slug>.webp) for each location:
 * the type's own icon, else a keyword stand-in, else the icon most used by the location's kind, else none
 * (the app then draws a badge in the category colour).
 */

export function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Type keyword → icon, for types without an icon of their own. First match wins. */
const STAND_INS: [RegExp, string][] = [
  [/\bcard$/i, 'collectible-card'],
  [/basketball|hoop/i, 'basketball'],
  [/fishing/i, 'fishing'],
  [/parachut|base ?jump/i, 'base-jump'],
  [/message in a bottle/i, 'message-bottle'],
  [/mural/i, 'mural'],
  [/playlist/i, 'playlist'],
  [/clothes|clothing/i, 'clothing'],
  [/shoe/i, 'footwear'],
  [/hair|barber/i, 'haircut'],
  [/tattoo/i, 'tattoo'],
  [/weapon/i, 'weapon-spawn'],
  [/station|bus|train|metro/i, 'public-transport'],
  [/caf[eé]|takeout|food|diner|restaurant/i, 'street-food'],
  [/parking|garage/i, 'garage'],
];

export function pickIcons(
  items: { kind: string; type: string }[],
  available: Set<string>,
): { icons: (string | null)[]; direct: number; standIn: number; byKind: number; none: number } {
  const own = (type: string): string | null => {
    const s = slug(type);
    if (available.has(s)) return s;
    for (const [re, icon] of STAND_INS) if (re.test(type) && available.has(icon)) return icon;
    return null;
  };

  // The icon each kind uses most among its own matches, for the rest of that kind.
  const tallies = new Map<string, Map<string, number>>();
  for (const it of items) {
    const icon = own(it.type);
    if (!icon) continue;
    const t = tallies.get(it.kind) ?? new Map<string, number>();
    t.set(icon, (t.get(icon) ?? 0) + 1);
    tallies.set(it.kind, t);
  }
  const kindIcon = new Map<string, string>();
  for (const [kind, t] of tallies)
    kindIcon.set(kind, [...t].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0]);

  let direct = 0;
  let standIn = 0;
  let byKind = 0;
  let none = 0;
  const icons = items.map((it) => {
    if (available.has(slug(it.type))) {
      direct++;
      return slug(it.type);
    }
    const o = own(it.type);
    if (o) {
      standIn++;
      return o;
    }
    const k = kindIcon.get(it.kind);
    if (k) {
      byKind++;
      return k;
    }
    none++;
    return null;
  });
  return { icons, direct, standIn, byKind, none };
}
