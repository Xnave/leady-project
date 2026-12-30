const MAIN = ["synced", "created", "updated", "skipped"] as const;
/** Worth a mention only when there are any. */
const ISSUES = ["noPhone", "invalidPhone", "duplicatePhone"] as const;

type Key = (typeof MAIN)[number] | (typeof ISSUES)[number];

/** Counters of the last sync, in the order the screens show them. */
export function shownStats(stats: Partial<Record<Key, number>>): [Key, number][] {
  const main = MAIN.flatMap((k): [Key, number][] => (stats[k] == null ? [] : [[k, stats[k]]]));
  return [...main, ...ISSUES.flatMap((k): [Key, number][] => (stats[k] ? [[k, stats[k]]] : []))];
}
