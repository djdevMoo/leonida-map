export interface DiffPoint {
  id: string;
  name: string;
  x: number;
  y: number;
}

export interface LocationDiff {
  added: DiffPoint[];
  removed: DiffPoint[];
  moved: { id: string; name: string; from: [number, number]; to: [number, number]; distance: number }[];
  renamed: { id: string; from: string; to: string }[];
}

/** Compare two location lists by id. "Moved" means more than `moveThreshold` map units. */
export function diffLocations(before: DiffPoint[], after: DiffPoint[], moveThreshold = 1): LocationDiff {
  const old = new Map(before.map((l) => [l.id, l]));
  const now = new Map(after.map((l) => [l.id, l]));
  const diff: LocationDiff = { added: [], removed: [], moved: [], renamed: [] };

  for (const [id, n] of now) {
    const o = old.get(id);
    if (!o) {
      diff.added.push(n);
      continue;
    }
    const distance = Math.hypot(n.x - o.x, n.y - o.y);
    if (distance > moveThreshold) {
      diff.moved.push({ id, name: n.name, from: [o.x, o.y], to: [n.x, n.y], distance });
    }
    if (n.name !== o.name) diff.renamed.push({ id, from: o.name, to: n.name });
  }
  for (const [id, o] of old) if (!now.has(id)) diff.removed.push(o);

  diff.moved.sort((a, b) => b.distance - a.distance);
  return diff;
}

export function formatDiff(d: LocationDiff, limit = 15): string {
  const lines = [
    `Locations: +${d.added.length} added, -${d.removed.length} removed, ${d.moved.length} moved > 1 unit, ${d.renamed.length} renamed`,
  ];
  const section = <T>(title: string, items: T[], fmt: (t: T) => string) => {
    if (items.length === 0) return;
    lines.push(`\n${title}:`);
    for (const item of items.slice(0, limit)) lines.push(`  ${fmt(item)}`);
    if (items.length > limit) lines.push(`  … and ${items.length - limit} more`);
  };
  section('Added', d.added, (l) => `${l.id}  ${l.name}`);
  section('Removed (progress on these will be archived, not deleted)', d.removed, (l) => `${l.id}  ${l.name}`);
  section(
    'Moved',
    d.moved,
    (m) => `${m.id}  ${m.name}: (${m.from.join(', ')}) → (${m.to.join(', ')}), ${m.distance.toFixed(2)} units`,
  );
  section('Renamed', d.renamed, (r) => `${r.id}  "${r.from}" → "${r.to}"`);
  return lines.join('\n');
}
