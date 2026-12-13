import type { KeyValueStore } from "../../domain/kv/KeyValueStore.ts";

interface Entry {
  value: string;
  expiresAt: number;
}

/**
 * Process-local {@link KeyValueStore}: the default when no REDIS_URL is set
 * (state lives as long as the process), and the one tests use.
 */
export class InMemoryKeyValueStore implements KeyValueStore {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  async get(key: string): Promise<string | null> {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    const expiresAt =
      ttlMs === undefined ? Number.POSITIVE_INFINITY : this.now() + ttlMs;
    this.entries.set(key, { value, expiresAt });
  }
}
