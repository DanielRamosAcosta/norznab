import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { GenericContainer, type StartedTestContainer } from "testcontainers";
import { RedisKeyValueStore } from "./RedisKeyValueStore.ts";
import { LoggerNoop } from "../../domain/services/LoggerNoop.ts";

describe("RedisKeyValueStore (real Redis)", () => {
  let container: StartedTestContainer;
  let url: string;

  beforeAll(async () => {
    container = await new GenericContainer("redis:7-alpine")
      .withExposedPorts(6379)
      .start();
    url = `redis://${container.getHost()}:${container.getMappedPort(6379)}`;
  }, 120_000);

  afterAll(async () => {
    await container?.stop();
  });

  it("stores and reads values, also across clients (a restart)", async () => {
    const first = new RedisKeyValueStore(url);
    await first.set("dontorrent:domain", "https://dontorrent.bargains");
    first.close();

    const second = new RedisKeyValueStore(url);
    expect(await second.get("dontorrent:domain")).toBe(
      "https://dontorrent.bargains",
    );
    expect(await second.get("missing")).toBeNull();
    second.close();
  });

  it("expires a value with a ttl", async () => {
    const store = new RedisKeyValueStore(url);
    await store.set("short", "x", 100);
    await new Promise((resolve) => setTimeout(resolve, 250));

    expect(await store.get("short")).toBeNull();
    store.close();
  });

  it("fails fast (instead of hanging) when Redis is unreachable", async () => {
    const warnings: string[] = [];
    const logger = Object.assign(new LoggerNoop(), {
      warn: (msg: string) => warnings.push(msg),
    });
    const store = new RedisKeyValueStore("redis://127.0.0.1:1", logger, 500);
    const started = Date.now();

    await expect(store.get("a")).rejects.toThrow(/not ready/);
    await expect(store.set("a", "1")).rejects.toThrow(/not ready/);
    expect(Date.now() - started).toBeLessThan(2_000);
    // Retries keep failing in the background, but the outage is logged once.
    expect(warnings).toEqual(["redis unavailable, retrying in the background"]);
    store.close();
  });
});
