// The rules for counting shots and working out what can be picked up, kept free of Foundry so the
// tests can run them.

// Adds one shot to an actor's tally for this combat. `hit` is true, false, or undefined when the
// attack had no single target to compare against. A tally from an older combat starts over.
export function tally(spent, { combat, item, thrown, hit }) {
  const fresh = spent?.combat === combat ? spent : { combat, items: {} };
  const before = fresh.items[item.id] ?? { name: item.name, img: item.img, data: item.data, thrown, shots: 0, hits: 0, misses: 0 };
  const after = {
    ...before,
    shots: before.shots + 1,
    hits: before.hits + (hit === true ? 1 : 0),
    misses: before.misses + (hit === false ? 1 : 0),
  };
  return { ...fresh, items: { ...fresh.items, [item.id]: after } };
}

// How many of one item come back. Thrown weapons are lying on the battlefield, so by default all of
// them do. Ammunition comes back at `share` percent, rounded down as in the rules, either of every
// shot or only of the ones that missed (a shot with no target to check counts as a miss).
export function recoverable(entry, { share = 50, missesOnly = false, thrownAll = true } = {}) {
  if (entry.thrown && thrownAll) return entry.shots;
  const pool = missesOnly ? entry.shots - entry.hits : entry.shots;
  return Math.floor((Math.max(0, pool) * Math.min(100, Math.max(0, share))) / 100);
}

// Everything one actor gets back, leaving out what rounds down to nothing.
export function plan(spent, rules) {
  return Object.entries(spent?.items ?? {})
    .map(([id, entry]) => ({ id, name: entry.name, img: entry.img, data: entry.data, shots: entry.shots, back: recoverable(entry, rules) }))
    .filter((p) => p.back > 0);
}
