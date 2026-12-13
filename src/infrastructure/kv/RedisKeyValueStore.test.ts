import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { GenericContainer, type StartedTestContainer } from "testcontainers";
import { RedisKeyValueStore } from "./RedisKeyValueStore.ts";
import { connectRedis } from "./redisClient.ts";
import { LoggerNoop } from "../../domain/services/LoggerNoop.ts";

describe("RedisKeyValueStore + connectRedis (real Redis)", () => {
  let container: StartedTestContainer;
  let url: string;
  const logger = new LoggerNoop();

  beforeAll(async () => {
    container = await new GenericContainer("redis:7-alpine")
      .withExposedPorts(6379)
      .start();
    url = `redis://${container.getHost()}:${container.getMappedPort(6379)}`;
  }, 120_000);

  afterAll(async () => {
    await container?.stop();
  });

  const connected = () => connectRedis(url, logger);

  it("stores and reads values, also across clients (a restart)", async () => {
    const first = await connected();
    await new RedisKeyValueStore(first).set(
      "dontorrent:domain",
      "https://dontorrent.bargains",
    );
    first.destroy();

    const second = await connected();
    const store = new RedisKeyValueStore(second);
    expect(await store.get("dontorrent:domain")).toBe(
      "https://dontorrent.bargains",
    );
    expect(await store.get("missing")).toBeNull();
    second.destroy();
  });

  it("expires a value with a ttl", async () => {
    const client = await connected();
    const store = new RedisKeyValueStore(client);
    await store.set("short", "x", 100);
    await new Promise((resolve) => setTimeout(resolve, 250));

    expect(await store.get("short")).toBeNull();
    client.destroy();
  });

  it("rejects quickly (instead of hanging) when Redis is unreachable at startup", async () => {
    const started = Date.now();

    await expect(
      connectRedis("redis://:secret@127.0.0.1:1", logger),
    ).rejects.toThrow("Could not connect to Redis at redis://:***@127.0.0.1:1");
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});
