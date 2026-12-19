// Short-lived shared results for the heavy reads (every lead of the company, the analytics windows).
// - Calls made at the same moment share one read (the Analytics tab asks four questions about the same leads).
// - A result is kept for a short time only, per person and company (row security can show people different rows).
// - Any change made through the CRM (every non-GET request, see lib/api.ts) drops everything kept, so a person
//   never sees their own change missing; other people's changes show after the short time has passed.
type Entry = { at: number; value: Promise<unknown> };

const store = new Map<string, Entry>();
const MAX_ENTRIES = 60;

export function memo<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && now - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = load();
  store.set(key, { at: now, value });
  // a failed read is not kept
  value.catch(() => { if (store.get(key)?.value === value) store.delete(key); });
  if (store.size > MAX_ENTRIES) {
    for (const [k, e] of store) { if (now - e.at > 120_000 || store.size > MAX_ENTRIES) store.delete(k); else break; }
  }
  return value;
}

/** Drops every kept result (called around each change). */
export function forgetReads(): void {
  store.clear();
}
