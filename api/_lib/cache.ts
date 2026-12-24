// -------------------------------------------------------------
// IN-MEMORY TTL CACHE (REDUÇÃO DE EGRESS & QUERIES REPETIDAS)
// -------------------------------------------------------------
interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const apiMemoryCache = new Map<string, CacheEntry<unknown>>();
const MAX_CACHE_ENTRIES = 250;

export const getCached = <T>(key: string): T | null => {
  if (process.env.NODE_ENV === "test") return null;
  const entry = apiMemoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    apiMemoryCache.delete(key);
    return null;
  }
  return entry.data as T;
};

export const setCached = <T>(key: string, data: T, ttlMs: number): void => {
  if (process.env.NODE_ENV === "test") return;
  if (apiMemoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = apiMemoryCache.keys().next().value;
    if (oldestKey) apiMemoryCache.delete(oldestKey);
  }
  apiMemoryCache.set(key, { data, expiresAt: Date.now() + ttlMs });
};
