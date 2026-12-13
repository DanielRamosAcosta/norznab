import { describe, it, expect } from "vitest";
import { InMemoryKeyValueStore } from "./InMemoryKeyValueStore.ts";

describe("InMemoryKeyValueStore", () => {
  it("returns what was set, and null for a missing key", async () => {
    const store = new InMemoryKeyValueStore();
    await store.set("a", "1");

    expect(await store.get("a")).toBe("1");
    expect(await store.get("b")).toBeNull();
  });

  it("forgets a value once its ttl has passed", async () => {
    let now = 1_000;
    const store = new InMemoryKeyValueStore(() => now);
    await store.set("a", "1", 500);

    now += 499;
    expect(await store.get("a")).toBe("1");
    now += 1;
    expect(await store.get("a")).toBeNull();
  });
});
