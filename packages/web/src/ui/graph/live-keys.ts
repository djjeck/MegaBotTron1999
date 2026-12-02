/**
 * A node's live config keys in the editor (docs/bot-os.md D205, D217): the paths of its config its
 * plugin marks live (`configLive`, dotted, `*` any one key), which Apply puts in force with no
 * restart. The node's panel marks the fields they cover, and says when what changed of its config
 * is live alone. The rules are the core's (`packages/core/src/live-config.ts`), which the web UI
 * may not import: a path covers its key and all under it; a change is walked while both sides are
 * objects (or absent), a list or a value compared whole.
 */

/** How much of a field its live paths cover: all of it, some key under it, or none. */
export type LiveMark = 'all' | 'some' | undefined;

const parts = (p: string): string[] => p.split('.');

/** How much of the field `name` the live paths `live` (relative to its form) cover. */
export function liveMark(live: readonly string[], name: string): LiveMark {
  let some = false;
  for (const p of live) {
    const [first, ...rest] = parts(p);
    if (first !== '*' && first !== name) continue;
    if (rest.length === 0) return 'all';
    some = true;
  }
  return some ? 'some' : undefined;
}

/** The live paths under the field `name`, relative to it: for its own form. */
export function liveUnder(live: readonly string[], name: string): string[] {
  return live.flatMap((p) => {
    const [first, ...rest] = parts(p);
    return (first === '*' || first === name) && rest.length > 0 ? [rest.join('.')] : [];
  });
}

/** Whether a path of keys is live: some live path is its start, `*` matching any one key. */
export function isLive(live: readonly string[], path: readonly string[]): boolean {
  return live.some((p) => {
    const ps = parts(p);
    return ps.length <= path.length && ps.every((k, i) => k === '*' || k === path[i]);
  });
}

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

const stable = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    record(x) === undefined
      ? x
      : Object.fromEntries(
          Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))
        )
  ) ?? 'undefined';

/** The paths, dotted, where two configs differ: walked while both sides are objects or absent. */
export function configChanges(a: unknown, b: unknown): string[] {
  const out: string[] = [];
  const walk = (x: unknown, y: unknown, at: string[]): void => {
    if (stable(x) === stable(y)) return;
    // Walked on while each side is an object or absent: a key added or taken out whole is walked
    // into, so that a live path under it may cover it.
    const walked = (v: unknown): boolean => v === undefined || record(v) !== undefined;
    const keys = [...new Set([...Object.keys(record(x) ?? {}), ...Object.keys(record(y) ?? {})])];
    if (!walked(x) || !walked(y) || keys.length === 0) {
      out.push(at.join('.'));
      return;
    }
    for (const k of keys.sort()) walk(record(x)?.[k], record(y)?.[k], [...at, k]);
  };
  walk(a ?? {}, b ?? {}, []);
  return out;
}

/**
 * What changed of a node's config from the saved one, split by whether a live path covers it
 * (D217): `live`, put in force by Apply with no restart; `restart`, the rest, which restarts.
 */
export function configChangeKinds(
  saved: Record<string, unknown> | undefined,
  draft: Record<string, unknown> | undefined,
  live: readonly string[]
): { live: string[]; restart: string[] } {
  const changes = configChanges(saved, draft);
  return {
    live: changes.filter((p) => isLive(live, parts(p))),
    restart: changes.filter((p) => !isLive(live, parts(p))),
  };
}
