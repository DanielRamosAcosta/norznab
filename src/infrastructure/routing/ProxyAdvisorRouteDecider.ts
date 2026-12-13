import { z } from "zod";
import type { HttpClient } from "../../domain/http/HttpClient.ts";
import type {
  Route,
  RouteDecider,
  RouteOutcome,
} from "../../domain/http/RouteDecider.ts";
import type { Logger } from "../../domain/services/Logger.ts";
import { LoggerNoop } from "../../domain/services/LoggerNoop.ts";
import { errorMessage } from "../../domain/utils/errorMessage.ts";

/** Contract of laliga-proxy's `GET /v1/route?host=<host>` endpoint. */
export const RouteAdviceSchema = z
  .object({
    host: z.string(),
    port: z.number().int(),
    addresses: z.array(z.string()),
    route: z.enum(["direct", "upstream"]),
    blocked: z.boolean(),
    matched_network: z.string().nullable(),
    // Last successful hayahora poll; null before the first one (and in the
    // proxy's static modes), where the route is still authoritative.
    updated_at: z.iso.datetime().nullable(),
  })
  .strict();

export type RouteAdvice = z.infer<typeof RouteAdviceSchema>;

export interface ProxyAdvisorOptions {
  /** Advice whose `updated_at` is older than this is ignored. */
  maxStaleMs?: number;
  /** Used when the response carries no `Cache-Control: max-age`. */
  defaultMaxAgeMs?: number;
  /** After a failed lookup, don't ask again for this long. */
  failureBackoffMs?: number;
  logger?: Logger;
  now?: () => number;
}

interface CacheEntry {
  expiresAt: number;
  advice: Promise<RouteAdvice | null>;
}

/**
 * Asks a routing-aware proxy (laliga-proxy) which route it would take for a
 * host, so a blocked host goes through the proxy before failing direct — no
 * failed attempt, no wait.
 *
 * The advisor can only push traffic *to* the proxy: when it says `direct` (or
 * is down, or its data is stale) the decision falls to `fallback` — the circuit
 * breaker — which still catches a block the advisor did not see (e.g. an
 * HTTP/3 failure the proxy never hears about).
 */
export class ProxyAdvisorRouteDecider implements RouteDecider {
  private readonly advisorUrl: string;
  private readonly http: HttpClient;
  private readonly fallback: RouteDecider;
  private readonly maxStaleMs: number;
  private readonly defaultMaxAgeMs: number;
  private readonly failureBackoffMs: number;
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    advisorUrl: string,
    http: HttpClient,
    fallback: RouteDecider,
    options: ProxyAdvisorOptions = {},
  ) {
    this.advisorUrl = advisorUrl.replace(/\/$/, "");
    this.http = http;
    this.fallback = fallback;
    this.maxStaleMs = options.maxStaleMs ?? 15 * 60_000;
    this.defaultMaxAgeMs = options.defaultMaxAgeMs ?? 60_000;
    this.failureBackoffMs = options.failureBackoffMs ?? 30_000;
    this.logger = (options.logger ?? new LoggerNoop()).forClass(
      ProxyAdvisorRouteDecider.name,
    );
    this.now = options.now ?? Date.now;
  }

  async decide(url: URL): Promise<Route> {
    const advice = await this.adviceFor(url.hostname);
    if (advice?.route === "upstream") return "proxy";
    return this.fallback.decide(url);
  }

  report(url: URL, route: Route, outcome: RouteOutcome): void {
    this.fallback.report(url, route, outcome);
  }

  private adviceFor(host: string): Promise<RouteAdvice | null> {
    const cached = this.cache.get(host);
    if (cached && this.now() < cached.expiresAt) return cached.advice;

    // Cache the in-flight promise so a burst of requests asks only once; it
    // expires once the answer (or failure) says for how long it holds.
    const entry: CacheEntry = {
      expiresAt: Number.POSITIVE_INFINITY,
      advice: this.fetchAdvice(host).then(({ advice, ttlMs }) => {
        entry.expiresAt = this.now() + ttlMs;
        return advice;
      }),
    };
    this.cache.set(host, entry);
    return entry.advice;
  }

  private async fetchAdvice(
    host: string,
  ): Promise<{ advice: RouteAdvice | null; ttlMs: number }> {
    const url = `${this.advisorUrl}/v1/route?host=${encodeURIComponent(host)}`;
    try {
      const response = await this.http.send({
        url,
        headers: { accept: "application/json" },
      });
      if (response.status !== 200) {
        throw new Error(
          `HTTP ${response.status}: ${response.body.toString("utf8").slice(0, 200)}`,
        );
      }
      const advice = RouteAdviceSchema.parse(
        JSON.parse(response.body.toString("utf8")),
      );
      const ttlMs = maxAgeMs(response.headers) ?? this.defaultMaxAgeMs;

      if (advice.updated_at !== null) {
        const ageMs = this.now() - Date.parse(advice.updated_at);
        if (ageMs > this.maxStaleMs) {
          this.logger.warn("route advice is stale, ignoring it", {
            host,
            updatedAt: advice.updated_at,
            ageMs,
          });
          return { advice: null, ttlMs };
        }
      }

      this.logger.debug("route advice", {
        host,
        route: advice.route,
        blocked: advice.blocked,
        matchedNetwork: advice.matched_network,
      });
      return { advice, ttlMs };
    } catch (error) {
      this.logger.warn("route advisor unavailable, using circuit breaker", {
        host,
        err: errorMessage(error),
      });
      return { advice: null, ttlMs: this.failureBackoffMs };
    }
  }
}

function maxAgeMs(
  headers: Record<string, string | string[] | undefined>,
): number | undefined {
  const raw = headers["cache-control"];
  const value = Array.isArray(raw) ? raw.join(",") : raw;
  const match = value?.match(/max-age=(\d+)/);
  return match ? Number(match[1]) * 1000 : undefined;
}
