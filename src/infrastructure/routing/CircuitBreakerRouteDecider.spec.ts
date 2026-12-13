import { describe, it, expect } from "vitest";
import { CircuitBreakerRouteDecider } from "./CircuitBreakerRouteDecider.ts";

const HOST = new URL("https://dontorrent.bargains/buscar");
const OTHER = new URL("https://www.elitetorrent.com/");

function breaker() {
  let now = 1_000_000;
  const decider = new CircuitBreakerRouteDecider({
    openMs: 60_000,
    probeTimeoutMs: 10_000,
    now: () => now,
  });
  return { decider, advance: (ms: number) => (now += ms) };
}

describe("CircuitBreakerRouteDecider", () => {
  it("goes direct while nothing has failed", async () => {
    const { decider } = breaker();
    expect(await decider.decide(HOST)).toBe("direct");
  });

  it("opens per host after a direct failure, leaving other hosts direct", async () => {
    const { decider } = breaker();
    decider.report(HOST, "direct", "unreachable");

    expect(await decider.decide(HOST)).toBe("proxy");
    expect(await decider.decide(OTHER)).toBe("direct");
  });

  it("ignores outcomes of the proxy route", async () => {
    const { decider } = breaker();
    decider.report(HOST, "proxy", "unreachable");
    expect(await decider.decide(HOST)).toBe("direct");
  });

  it("after openMs lets exactly one request probe direct (half-open)", async () => {
    const { decider, advance } = breaker();
    decider.report(HOST, "direct", "unreachable");
    advance(60_001);

    expect(await decider.decide(HOST)).toBe("direct"); // the probe
    expect(await decider.decide(HOST)).toBe("proxy"); // others wait
  });

  it("closes the circuit when the probe succeeds", async () => {
    const { decider, advance } = breaker();
    decider.report(HOST, "direct", "unreachable");
    advance(60_001);
    await decider.decide(HOST);
    decider.report(HOST, "direct", "ok");

    expect(await decider.decide(HOST)).toBe("direct");
    expect(await decider.decide(HOST)).toBe("direct");
  });

  it("reopens when the probe fails", async () => {
    const { decider, advance } = breaker();
    decider.report(HOST, "direct", "unreachable");
    advance(60_001);
    await decider.decide(HOST);
    decider.report(HOST, "direct", "unreachable");

    expect(await decider.decide(HOST)).toBe("proxy");
    advance(30_000);
    expect(await decider.decide(HOST)).toBe("proxy");
  });

  it("abandons a probe that never reports and probes again", async () => {
    const { decider, advance } = breaker();
    decider.report(HOST, "direct", "unreachable");
    advance(60_001);
    await decider.decide(HOST); // probe lost
    advance(10_001);

    expect(await decider.decide(HOST)).toBe("direct");
  });
});
