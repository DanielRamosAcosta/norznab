import type { RedisClientType } from "redis";
import type { KeyValueStore } from "../../domain/kv/KeyValueStore.ts";

/**
 * {@link KeyValueStore} on Redis (REDIS_URL), so state survives restarts.
 * Just the commands: the client's lifecycle (connect on activation, destroy on
 * deactivation) belongs to the container — see `createRedisClient`.
 */
export class RedisKeyValueStore implements KeyValueStore {
  private readonly client: RedisClientType;

  constructor(client: RedisClientType) {
    this.client = client;
  }

  get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    await this.client.set(
      key,
      value,
      ttlMs === undefined
        ? undefined
        : { expiration: { type: "PX", value: ttlMs } },
    );
  }
}
