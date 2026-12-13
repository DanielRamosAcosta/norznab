import z from "zod";

export const ConfigSchema = z.object({
  // Seed domain, last resort at startup after privtr.ee and the stored domain;
  // any older domain also works since DonTorrent 301s it to the current one.
  DON_TORRENT_BASE_URL: z.string().default("https://dontorrent.bargains"),
  // Max DonTorrent requests in flight. Cloudflare answers 429/403 when a
  // search resolves every edition at once (page + PoW + download each).
  DON_TORRENT_MAX_CONCURRENCY: z.coerce.number().int().min(1).default(2),
  // How DonTorrent results link to their torrent:
  // - deferred: a link to norznab's /download, which solves the PoW only when
  //   an *arr grabs it (one PoW per grab; fast searches; size from the sheet,
  //   unknown for TV episodes).
  // - eager: solve the PoW and fetch every torrent at search time (magnet +
  //   exact size, but slow searches that burn DonTorrent's per-IP quota).
  DON_TORRENT_LINKS: z.enum(["deferred", "eager"]).default("deferred"),
  ELITE_TORRENT_BASE_URL: z.string().default("https://www.elitetorrent.com"),
  // Per-request timeout of the shared HTTP/3 transport (DonTorrent,
  // EliteTorrent). Kept short so a stalled QUIC request fails fast (and is
  // retried) instead of pinning the whole search for minutes.
  HTTP3_TIMEOUT_MS: z.coerce.number().default(15_000),
  TMDB_API_KEY: z.string(),
  // Optional Redis (redis://host:6379) to keep state across restarts — today
  // the last DonTorrent domain. Without it, that state lives in memory.
  REDIS_URL: z.url().optional(),

  // --- Optional routing (default: everything direct, no proxy needed) ---
  // Any HTTP CONNECT proxy (gluetun, laliga-proxy, …). When set, a source host
  // whose direct path is unreachable is retried through it and kept on it for
  // ROUTE_BREAKER_OPEN_MS (circuit breaker).
  FALLBACK_PROXY_URL: z.url().optional(),
  FALLBACK_PROXY_TIMEOUT_MS: z.coerce.number().default(30_000),
  ROUTE_BREAKER_OPEN_MS: z.coerce.number().default(5 * 60_000),
  // A routing-aware proxy exposing `GET /v1/route?host=` (laliga-proxy :9090):
  // hosts it routes upstream go through FALLBACK_PROXY_URL without failing
  // direct first.
  ROUTE_ADVISOR_URL: z.url().optional(),
});

export const config = ConfigSchema.refine(
  (c) => !c.ROUTE_ADVISOR_URL || c.FALLBACK_PROXY_URL,
  {
    message: "ROUTE_ADVISOR_URL needs FALLBACK_PROXY_URL to route through",
    path: ["ROUTE_ADVISOR_URL"],
  },
).parse(process.env);
