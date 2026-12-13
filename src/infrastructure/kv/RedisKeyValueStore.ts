import { createClient, type RedisClientType } from "redis";
import type { KeyValueStore } from "../../domain/kv/KeyValueStore.ts";
import type { Logger } from "../../domain/services/Logger.ts";
import { LoggerNoop } from "../../domain/services/LoggerNoop.ts";
import { errorMessage } from "../../domain/utils/errorMessage.ts";

/**
 * {@link KeyValueStore} on Redis (REDIS_URL), so state survives pod restarts.
 *
 * Treated as a cache that can be down: an operation waits at most
 * `readyTimeoutMs` for the connection and then fails, commands never queue
 * while disconnected (`disableOfflineQueue`), the client keeps reconnecting in
 * the background, and connection errors are logged, never thrown at startup.
 *
 * (`connect()` alone can't be awaited: with Redis down it keeps retrying and
 * its promise never settles.)
 */
export class RedisKeyValueStore implements KeyValueStore {
  private readonly client: RedisClientType;
  private readonly ready: Promise<void>;
  private readonly readyTimeoutMs: number;

  constructor(
    url: string,
    logger: Logger = new LoggerNoop(),
    readyTimeoutMs = 2_000,
  ) {
    this.readyTimeoutMs = readyTimeoutMs;
    const log = logger.forClass(RedisKeyValueStore.name);
    this.client = createClient({
      url,
      disableOfflineQueue: true,
      socket: { connectTimeout: 2_000 },
    });
    // Without an "error" listener node-redis re-throws and crashes. While down
    // it retries every ~2 s and errors each time: log the outage once, and
    // its end.
    let down = false;
    this.client.on("error", (error: unknown) => {
      if (down) return;
      down = true;
      log.warn("redis unavailable, retrying in the background", {
        err: errorMessage(error),
      });
    });
    this.client.on("ready", () => {
      if (!down) return;
      down = false;
      log.info("redis available again");
    });
    this.ready = new Promise((resolve) => this.client.once("ready", resolve));
    // Errors are reported by the listener above.
    this.client.connect().catch(() => {});
  }

  async get(key: string): Promise<string | null> {
    await this.whenReady();
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    await this.whenReady();
    await this.client.set(
      key,
      value,
      ttlMs === undefined
        ? undefined
        : { expiration: { type: "PX", value: ttlMs } },
    );
  }

  private async whenReady(): Promise<void> {
    if (this.client.isReady) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.ready,
      new Promise((resolve) => {
        timer = setTimeout(resolve, this.readyTimeoutMs);
      }),
    ]);
    clearTimeout(timer);
    if (!this.client.isReady) {
      throw new Error(`Redis not ready after ${this.readyTimeoutMs}ms`);
    }
  }

  close(): void {
    this.client.destroy();
  }
}
