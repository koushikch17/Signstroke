// What one running copy of the function remembers. Best effort: Vercel may start another copy or stop this one.
/** Entries vanish after ttl. The oldest go first when it is full. */
export function createMemory({ now, ttl, max = 2000 }) {
  const map = new Map();
  return {
    get(key) { const e = map.get(key); return e && e.until > now() ? e.value : undefined; },
    set(key, value) {
      map.delete(key);
      for (const [k, e] of map) { if (e.until > now() && map.size < max) break; map.delete(k); } // oldest first
      map.set(key, { value, until: now() + ttl });
    },
    delete(key) { map.delete(key); },
  };
}

/** take() answers 0 when it is allowed, else the seconds to wait. */
export function createLimit({ now, count, ms }) {
  const seen = createMemory({ now, ttl: ms });
  return {
    take(id) {
      const times = (seen.get(id) ?? []).filter(t => t > now() - ms);
      if (times.length >= count) return Math.max(1, Math.ceil((times[0] + ms - now()) / 1000));
      seen.set(id, [...times, now()]);
      return 0;
    },
  };
}
