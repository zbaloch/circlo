/**
 * Refreshing a paged list without losing my place (owner 2026-12-08): coming back to a profile reloads its first page;
 * the fresh page replaces the top of what's loaded, and everything already loaded past it stays, so the list keeps its
 * length and the scroll position holds. Pure.
 */
export function keepLoaded<T>(
  loaded: T[] | null,
  fresh: T[],
  opts: { id: (x: T) => string; at: (x: T) => number; more: boolean; oldestFirst?: boolean },
): T[] {
  // No more than the fresh page: it's the whole list.
  if (!loaded || !opts.more || !fresh.length) return fresh;
  const seen = new Set(fresh.map(opts.id));
  const edge = opts.at(fresh[fresh.length - 1]);
  const past = (x: T) => (opts.oldestFirst ? opts.at(x) > edge : opts.at(x) < edge);
  return [...fresh, ...loaded.filter((x) => !seen.has(opts.id(x)) && past(x))];
}
