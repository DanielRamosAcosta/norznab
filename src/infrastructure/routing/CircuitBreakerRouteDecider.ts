import type {
  Route,
  RouteDecider,
  RouteOutcome,
} from "../../domain/http/RouteDecider.ts";
import type { Logger } from "../../domain/services/Logger.ts";
import { LoggerNoop } from "../../domain/services/LoggerNoop.ts";

export interface CircuitBreakerOptions {
  /** How long a host stays on the proxy after its direct path failed. */
  openMs?: number;
  /** A half-open probe that never reports back is abandoned after this. */
  probeTimeoutMs?: number;
  logger?: Logger;
  now?: () => number;
}

interface HostState {
  openUntil: number;
  probeStartedAt?: number;
}

/**
 * Per-host circuit breaker — the default, dependency-free strategy.
 *
 * - closed (no state): go direct.
 * - open: the direct path just failed → go through the proxy for `openMs`,
 *   so a block costs one failed attempt instead of one per request.
 * - half-open: once `openMs` elapses, ONE request probes direct while the
 *   rest keep using the proxy; success closes the circuit, failure reopens it.
 */
export class CircuitBreakerRouteDecider implements RouteDecider {
  private readonly hosts = new Map<string, HostState>();
  private readonly openMs: number;
  private readonly probeTimeoutMs: number;
  private readonly logger: Logger;
  private readonly now: () => number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.openMs = options.openMs ?? 5 * 60_000;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 60_000;
    this.logger = (options.logger ?? new LoggerNoop()).forClass(
      CircuitBreakerRouteDecider.name,
    );
    this.now = options.now ?? Date.now;
  }

  async decide(url: URL): Promise<Route> {
    const state = this.hosts.get(url.host);
    if (!state) return "direct";

    const now = this.now();
    if (now < state.openUntil) return "proxy";

    const probing =
      state.probeStartedAt !== undefined &&
      now - state.probeStartedAt < this.probeTimeoutMs;
    if (probing) return "proxy";

    state.probeStartedAt = now;
    this.logger.info("circuit half-open, probing direct", { host: url.host });
    return "direct";
  }

  report(url: URL, route: Route, outcome: RouteOutcome): void {
    if (route !== "direct") return;

    if (outcome === "unreachable") {
      const wasOpen = this.hosts.has(url.host);
      this.hosts.set(url.host, { openUntil: this.now() + this.openMs });
      this.logger.warn(
        wasOpen
          ? "direct still unreachable, circuit reopened"
          : "circuit opened",
        { host: url.host, openMs: this.openMs },
      );
      return;
    }

    if (this.hosts.delete(url.host)) {
      this.logger.info("direct reachable again, circuit closed", {
        host: url.host,
      });
    }
  }
}
