import { describe, it, expect } from "vitest";
import type { HttpClient } from "../../http/HttpClient.ts";
import type { KeyValueStore } from "../../kv/KeyValueStore.ts";
import {
  DonTorrentDomainResolver,
  parseProfileDomain,
} from "./DonTorrentDomainResolver.ts";
import { InMemoryKeyValueStore } from "../../../infrastructure/kv/InMemoryKeyValueStore.ts";

// As served by privtr.ee/@DonTorrent (trimmed): links embedded as JSON.
const PROFILE_HTML = `<script>{"links":[{"id":"280318793","kind":"link","title":"Dominio Actual","url":"https:\\/\\/dontorrent.bargains","clickPath":"\\/going\\/280318793"},{"id":"679426821","title":"🔗 Proxy de DonTorrent","url":"https:\\/\\/proxy.example"}]}</script>`;

const SEED = "https://dontorrent.seed";

function profile(reply: { status: number; body: string } | "down"): HttpClient {
  return {
    async send(request) {
      if (reply === "down") throw new Error("All protocols failed");
      return {
        status: reply.status,
        url: request.url,
        headers: {},
        body: Buffer.from(reply.body),
      };
    },
  };
}

const brokenStore: KeyValueStore = {
  get: async () => {
    throw new Error("ECONNREFUSED");
  },
  set: async () => {
    throw new Error("ECONNREFUSED");
  },
};

describe("parseProfileDomain", () => {
  it('reads the "Dominio Actual" link', () => {
    expect(parseProfileDomain(PROFILE_HTML)).toBe(
      "https://dontorrent.bargains",
    );
  });

  it.each([
    ["no such link", "<html>nothing</html>"],
    ["not https", '{"title":"Dominio Actual","url":"http:\\/\\/x.test"}'],
    ["not a URL", '{"title":"Dominio Actual","url":"nope"}'],
  ])("returns null when %s", (_, html) => {
    expect(parseProfileDomain(html)).toBeNull();
  });
});

describe("DonTorrentDomainResolver", () => {
  it("prefers privtr.ee and stores what it found", async () => {
    const store = new InMemoryKeyValueStore();
    await store.set("dontorrent:domain", "https://dontorrent.old");
    const resolver = new DonTorrentDomainResolver(
      profile({ status: 200, body: PROFILE_HTML }),
      store,
      SEED,
    );

    expect(await resolver.initialDomain()).toBe("https://dontorrent.bargains");
    expect(await store.get("dontorrent:domain")).toBe(
      "https://dontorrent.bargains",
    );
  });

  it.each([
    ["privtr.ee unreachable", "down" as const],
    ["privtr.ee without the link", { status: 200, body: "<html></html>" }],
    ["privtr.ee erroring", { status: 503, body: "" }],
  ])("falls back to the stored domain when %s", async (_, reply) => {
    const store = new InMemoryKeyValueStore();
    await store.set("dontorrent:domain", "https://dontorrent.last");

    const resolver = new DonTorrentDomainResolver(profile(reply), store, SEED);

    expect(await resolver.initialDomain()).toBe("https://dontorrent.last");
  });

  it("falls back to the seed when nothing else is known", async () => {
    const resolver = new DonTorrentDomainResolver(
      profile("down"),
      new InMemoryKeyValueStore(),
      SEED,
    );
    expect(await resolver.initialDomain()).toBe(SEED);
  });

  it("never fails because of the store", async () => {
    const down = new DonTorrentDomainResolver(
      profile("down"),
      brokenStore,
      SEED,
    );
    expect(await down.initialDomain()).toBe(SEED);
    await expect(down.remember("https://x.test")).resolves.toBeUndefined();

    const up = new DonTorrentDomainResolver(
      profile({ status: 200, body: PROFILE_HTML }),
      brokenStore,
      SEED,
    );
    expect(await up.initialDomain()).toBe("https://dontorrent.bargains");
  });

  it("remember() stores a domain learned at runtime", async () => {
    const store = new InMemoryKeyValueStore();
    await new DonTorrentDomainResolver(profile("down"), store, SEED).remember(
      "https://dontorrent.new",
    );
    expect(await store.get("dontorrent:domain")).toBe("https://dontorrent.new");
  });
});
