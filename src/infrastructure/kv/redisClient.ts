import { createClient, type RedisClientType } from "redis";
import type { Logger } from "../../domain/services/Logger.ts";
import { errorMessage } from "../../domain/utils/errorMessage.ts";

/**
 * Connects to Redis, or rejects if it can't at startup: a configured but
 * unreachable REDIS_URL is a misconfiguration, and it should crash the
 * container (see `serve.ts`) rather than silently run without persistence.
 *
 * node-redis retries forever by default, so a plain `connect()` would never
 * settle with Redis down. Here it gives up after a couple of quick retries
 * while starting, and only once connected does it keep reconnecting (with
 * backoff) through later outages. Commands fail fast while disconnected
 * instead of queueing.
 */
export async function connectRedis(
  url: string,
  logger: Logger,
): Promise<RedisClientType> {
  let connected = false;
  const client: RedisClientType = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 2_000,
      reconnectStrategy: (retries) =>
        connected
          ? Math.min(2 ** retries * 100, 30_000)
          : retries < 2
            ? 200
            : new Error("Redis unreachable at startup"),
    },
  });
  // Required by node-redis: without an "error" listener it crashes the process.
  client.on("error", (error: unknown) => {
    logger.warn("redis error", { err: errorMessage(error) });
  });

  try {
    await client.connect();
  } catch (error) {
    throw new Error(`Could not connect to Redis at ${redact(url)}`, {
      cause: error,
    });
  }
  connected = true;
  return client;
}

/** The URL without its password, for logs. */
function redact(url: string): string {
  const parsed = new URL(url);
  if (parsed.password) parsed.password = "***";
  return parsed.href;
}
