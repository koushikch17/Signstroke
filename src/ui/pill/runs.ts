/** One capture at a time. Ids only grow: an old or finished id finds nothing. */
export function createRuns<T>(): { start(id: number, value: T): boolean; get(id: number): T | undefined; current(): T | undefined; end(id: number): void } {
  let newest = -Infinity, value: T | undefined;
  return {
    start(id, v) { if (id <= newest) return false; newest = id; value = v; return true; },
    get: id => (id === newest ? value : undefined),
    current: () => value,
    end(id) { if (id === newest) value = undefined; },
  };
}
