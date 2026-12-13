import { describe, it, expect } from "vitest";
import type { HttpClient, HttpRequest } from "../../domain/http/HttpClient.ts";
import { HttpConnectionError } from "../../domain/http/HttpConnectionError.ts";
import type {
  Route,
  RouteDecider,
  RouteOutcome,
} from "../../domain/http/RouteDecider.ts";
import { RoutingHttpClient } from "./RoutingHttpClient.ts";

function transport(behaviour: "ok" | "unreachable" | "boom" | 503) {
  const seen: HttpRequest[] = [];
  const client: HttpClient = {
    async send(request) {
      seen.push(request);
      if (behaviour === "unreachable") {
        throw new HttpConnectionError(request.url, "All protocols failed");
      }
      if (behaviour === "boom") throw new Error("bug");
      const status = behaviour === "ok" ? 200 : behaviour;
      return { status, url: request.url, headers: {}, body: Buffer.alloc(0) };
    },
  };
  return { client, seen };
}

function fixedDecider(route: Route) {
  const reports: Array<[Route, RouteOutcome]> = [];
  const decider: RouteDecider = {
    decide: async () => route,
    report: (_url, r, outcome) => reports.push([r, outcome]),
  };
  return { decider, reports };
}

const REQUEST = { url: "https://dontorrent.bargains/buscar" };

describe("RoutingHttpClient", () => {
  it("uses the route the decider picks and reports ok", async () => {
    const direct = transport("ok");
    const proxy = transport("ok");
    const { decider, reports } = fixedDecider("proxy");

    await new RoutingHttpClient(decider, direct.client, proxy.client).send(
      REQUEST,
    );

    expect(direct.seen).toHaveLength(0);
    expect(proxy.seen).toHaveLength(1);
    expect(reports).toEqual([["proxy", "ok"]]);
  });

  it("falls back to the proxy when direct is unreachable, reporting both", async () => {
    const direct = transport("unreachable");
    const proxy = transport("ok");
    const { decider, reports } = fixedDecider("direct");

    const response = await new RoutingHttpClient(
      decider,
      direct.client,
      proxy.client,
    ).send(REQUEST);

    expect(response.status).toBe(200);
    expect(proxy.seen[0]).toEqual(REQUEST);
    expect(reports).toEqual([
      ["direct", "unreachable"],
      ["proxy", "ok"],
    ]);
  });

  it("does NOT fall back on an HTTP error status — the path works", async () => {
    const direct = transport(503);
    const proxy = transport("ok");
    const { decider, reports } = fixedDecider("direct");

    const response = await new RoutingHttpClient(
      decider,
      direct.client,
      proxy.client,
    ).send(REQUEST);

    expect(response.status).toBe(503);
    expect(proxy.seen).toHaveLength(0);
    expect(reports).toEqual([["direct", "ok"]]);
  });

  it("does NOT fall back on a non-connection error", async () => {
    const direct = transport("boom");
    const proxy = transport("ok");
    const { decider, reports } = fixedDecider("direct");

    await expect(
      new RoutingHttpClient(decider, direct.client, proxy.client).send(REQUEST),
    ).rejects.toThrow("bug");
    expect(proxy.seen).toHaveLength(0);
    expect(reports).toEqual([]);
  });

  it("surfaces a proxy failure without retrying direct", async () => {
    const direct = transport("ok");
    const proxy = transport("unreachable");
    const { decider, reports } = fixedDecider("proxy");

    await expect(
      new RoutingHttpClient(decider, direct.client, proxy.client).send(REQUEST),
    ).rejects.toBeInstanceOf(HttpConnectionError);
    expect(direct.seen).toHaveLength(0);
    expect(reports).toEqual([["proxy", "unreachable"]]);
  });
});
