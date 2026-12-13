/**
 * Small string key-value store for state worth keeping across restarts but
 * fine to lose (a cache, never a source of truth): every caller must cope with
 * a miss, and with the store being down.
 */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs?: number): Promise<void>;
}
