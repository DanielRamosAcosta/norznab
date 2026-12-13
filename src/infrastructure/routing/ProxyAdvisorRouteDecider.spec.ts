import { describe, it, expect } from "vitest";
import type { HttpClient, HttpRequest } from "../../domain/http/HttpClient.ts";
import { HttpConnectionError } from "../../domain/http/HttpConnectionError.ts";
import type {
  Route,
  RouteDecider,
  RouteOutcome,
} from "../../domain/http/RouteDecider.ts";
import {
  ProxyAdvisorRouteDecider,
  type RouteAdvice,
} from "./ProxyAdvisorRouteDecider.ts";

const NOW = Date.parse("2026-12-13T13:30:00Z");
const DONTORRENT = new URL("https://dontorrent.bargains/buscar");

// Shape of a real laliga-proxy answer (IPv6 included, as it returns them).
function advice(overrides: Partial<RouteAdvice> = {}): RouteAdvice {
  return {
    host: "dontorrent.bargains",
    port: 443,
    addresses: [
      "188.114.96.5",
      "188.114.97.5",
      "2a06:98c1:3121::5",
      "2a06:98c1:3120::5",
    ],
    route: "upstream",
    blocked: true,
    matched_network: "188.114.96.0/23",
    updated_at: "2026-12-13T13:25:49Z",
    ...overrides,
  };
}

type Reply = { status: number; body: unknown; cacheControl?: string } | "down";

function advisor(reply: Reply) {
  const seen: HttpRequest[] = [];
  const http: HttpClient = {
    async send(request) {
      seen.push(request);
      if (reply === "down") {
        throw new HttpConnectionError(request.url, "ECONNREFUSED");
      }
      return {
        status: reply.status,
        url: request.url,
        headers: reply.cacheControl
          ? { "cache-control": reply.cacheControl }
          : {},
        body: Buffer.from(JSON.stringify(reply.body)),
      };
    },
  };
  return { http, seen };
}

function fallback(route: Route) {
  const reports: Array<[Route, RouteOutcome]> = [];
  const decider: RouteDecider = {
    decide: async () => route,
    report: (_u, r, o) => reports.push([r, o]),
  };
  return { decider, reports };
}

function build(reply: Reply, fallbackRoute: Route = "direct") {
  let now = NOW;
  const a = advisor(reply);
  const f = fallback(fallbackRoute);
  const decider = new ProxyAdvisorRouteDecider(
    "http://laliga-proxy:9090/",
    a.http,
    f.decider,
    { now: () => now },
  );
  return {
    decider,
    seen: a.seen,
    reports: f.reports,
    advance: (ms: number) => (now += ms),
  };
}

describe("ProxyAdvisorRouteDecider", () => {
  it("asks the advisor for the host and routes upstream advice through the proxy", async () => {
    const { decider, seen } = build({ status: 200, body: advice() });

    expect(await decider.decide(DONTORRENT)).toBe("proxy");
    expect(seen[0].url).toBe(
      "http://laliga-proxy:9090/v1/route?host=dontorrent.bargains",
    );
  });

  it("routes upstream advice from the proxy's own breaker (blocked, no network) through the proxy", async () => {
    const { decider } = build({
      status: 200,
      body: advice({ matched_network: null }),
    });
    expect(await decider.decide(DONTORRENT)).toBe("proxy");
  });

  it("defers to the fallback when the advisor says direct", async () => {
    const direct = build(
      { status: 200, body: advice({ route: "direct", blocked: false }) },
      "direct",
    );
    expect(await direct.decider.decide(DONTORRENT)).toBe("direct");

    // ...so an open circuit breaker still wins over a "direct" advice.
    const breakerOpen = build(
      { status: 200, body: advice({ route: "direct", blocked: false }) },
      "proxy",
    );
    expect(await breakerOpen.decider.decide(DONTORRENT)).toBe("proxy");
  });

  it("trusts the route when updated_at is null (before the first poll, static modes)", async () => {
    const { decider } = build({
      status: 200,
      body: advice({ updated_at: null }),
    });
    expect(await decider.decide(DONTORRENT)).toBe("proxy");
  });

  it("caches the advice for max-age and asks again afterwards", async () => {
    const { decider, seen, advance } = build({
      status: 200,
      body: advice(),
      cacheControl: "max-age=30",
    });

    await decider.decide(DONTORRENT);
    await decider.decide(DONTORRENT);
    expect(seen).toHaveLength(1);

    advance(30_001);
    await decider.decide(DONTORRENT);
    expect(seen).toHaveLength(2);
  });

  it("asks only once for a concurrent burst", async () => {
    const { decider, seen } = build({ status: 200, body: advice() });
    await Promise.all(
      Array.from({ length: 5 }, () => decider.decide(DONTORRENT)),
    );
    expect(seen).toHaveLength(1);
  });

  it("ignores stale advice and uses the fallback", async () => {
    const { decider } = build(
      { status: 200, body: advice({ updated_at: "2026-12-13T10:00:00Z" }) },
      "direct",
    );
    expect(await decider.decide(DONTORRENT)).toBe("direct");
  });

  it.each<[string, Reply]>([
    ["advisor down", "down"],
    [
      "502 dns",
      { status: 502, body: { error: "dns", detail: "failed to lookup" } },
    ],
    [
      "404 (old proxy without the endpoint)",
      { status: 404, body: { error: "not found" } },
    ],
    ["body off-contract", { status: 200, body: { route: "upstream" } }],
    ["unexpected field", { status: 200, body: { ...advice(), extra: 1 } }],
  ])(
    "falls back when the advisor fails (%s) and backs off",
    async (_, reply) => {
      const { decider, seen, advance } = build(reply, "direct");

      expect(await decider.decide(DONTORRENT)).toBe("direct");
      await decider.decide(DONTORRENT);
      expect(seen).toHaveLength(1); // backoff: no hammering

      advance(30_001);
      await decider.decide(DONTORRENT);
      expect(seen).toHaveLength(2);
    },
  );

  it("forwards outcomes to the fallback so the breaker keeps learning", () => {
    const { decider, reports } = build({ status: 200, body: advice() });
    decider.report(DONTORRENT, "direct", "unreachable");
    expect(reports).toEqual([["direct", "unreachable"]]);
  });
});
