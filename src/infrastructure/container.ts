import { Container, bindingScopeValues } from "inversify";
import { config } from "./config.ts";
import { Token } from "../domain/Token.ts";
import { TMDB } from "../domain/clients/tmdb/TMDB.ts";
import { DonTorrentScrapper } from "../domain/providers/dontorrent/client/DonTorrentScrapper.ts";
import { DonTorrentWrapper } from "../domain/providers/dontorrent/DonTorrentWrapper.ts";
import { DonTorrentTVAdapter } from "../domain/providers/dontorrent/DonTorrentTVAdapter.ts";
import { DonTorrentMovieAdapter } from "../domain/providers/dontorrent/DonTorrentMovieAdapter.ts";
import { DonTorrentScrapperLocalCache } from "../domain/providers/dontorrent/client/DonTorrentScrapperLocalCache.ts";
import { EliteTorrentScrapper } from "../domain/providers/elitetorrent/client/EliteTorrentScrapper.ts";
import { EliteTorrentMovieAdapter } from "../domain/providers/elitetorrent/EliteTorrentMovieAdapter.ts";
import { RequestHandler } from "../domain/handlers/RequestHandler.ts";
import { DonTorrentDownloadHandler } from "../domain/providers/dontorrent/DonTorrentDownloadHandler.ts";
import {
  DeferredDonTorrentLinker,
  EagerDonTorrentLinker,
} from "../domain/providers/dontorrent/DonTorrentLinker.ts";
import { LoggerPino } from "../domain/services/LoggerPino.ts";
import type { Logger } from "../domain/services/Logger.ts";
import { TVMaze } from "../domain/clients/tvmaze/TVMaze.ts";
import type { HttpClient } from "../domain/http/HttpClient.ts";
import type { KeyValueStore } from "../domain/kv/KeyValueStore.ts";
import { InMemoryKeyValueStore } from "./kv/InMemoryKeyValueStore.ts";
import { RedisKeyValueStore } from "./kv/RedisKeyValueStore.ts";
import { connectRedis } from "./kv/redisClient.ts";
import type { RedisClientType } from "redis";
import { DonTorrentDomainResolver } from "../domain/providers/dontorrent/DonTorrentDomainResolver.ts";
import { QuicoHttp3Client } from "./http/QuicoHttp3Client.ts";
import { FollowRedirectsHttpClient } from "./http/FollowRedirectsHttpClient.ts";
import { ConcurrencyLimitHttpClient } from "./http/ConcurrencyLimitHttpClient.ts";
import { RoutingHttpClient } from "./http/RoutingHttpClient.ts";
import { UndiciHttpClient } from "./http/UndiciHttpClient.ts";
import { CircuitBreakerRouteDecider } from "./routing/CircuitBreakerRouteDecider.ts";
import { ProxyAdvisorRouteDecider } from "./routing/ProxyAdvisorRouteDecider.ts";
import type { RouteDecider } from "../domain/http/RouteDecider.ts";

export const container = new Container({
  defaultScope: bindingScopeValues.Singleton,
});

// Clients — TMDB and TVMaze are reachable over plain TCP (and TVMaze has no
// HTTP/3), so they keep their own ky clients.
container.bind(Token.TMDB).toDynamicValue(TMDB.create);
container.bind(Token.TVMAZE).toDynamicValue(TVMaze.create);

// Transport of the torrent sources (DonTorrent, EliteTorrent), shared by both:
// HTTP/3, because the ISP resets their TCP TLS handshakes by SNI and QUIC is
// not inspected; redirects followed on top, so each hop is routed on its own.
// With a FALLBACK_PROXY_URL, a router sends blocked hosts through that proxy
// (TCP over the VPN dodges both the SNI and the LaLiga IP blocks); with a
// ROUTE_ADVISOR_URL too, it asks the proxy up front which hosts are blocked.
container.bind(Token.SOURCE_HTTP_CLIENT).toDynamicValue(async (context) => {
  const logger = await context.getAsync<Logger>(Token.LOGGER);
  if (!config.FALLBACK_PROXY_URL) {
    return new FollowRedirectsHttpClient(
      new QuicoHttp3Client(config.HTTP3_TIMEOUT_MS, logger),
    );
  }

  // With a proxy to fall back to, a failed HTTP/3 attempt goes straight to it:
  // quico's own retries would only delay that (3 × timeout during a block).
  const http3 = new QuicoHttp3Client(config.HTTP3_TIMEOUT_MS, logger, 0);
  const breaker = new CircuitBreakerRouteDecider({
    openMs: config.ROUTE_BREAKER_OPEN_MS,
    logger,
  });
  const decider: RouteDecider = config.ROUTE_ADVISOR_URL
    ? new ProxyAdvisorRouteDecider(
        config.ROUTE_ADVISOR_URL,
        new UndiciHttpClient({ timeoutMs: 3_000 }),
        breaker,
        { logger },
      )
    : breaker;

  return new FollowRedirectsHttpClient(
    new RoutingHttpClient(
      decider,
      http3,
      new UndiciHttpClient({
        proxyUrl: config.FALLBACK_PROXY_URL,
        timeoutMs: config.FALLBACK_PROXY_TIMEOUT_MS,
      }),
      logger,
    ),
  );
});

// Redis client, only with REDIS_URL: connected when first resolved (it fails
// if Redis is unreachable — `serve.ts` resolves it before listening, so a bad
// REDIS_URL crashes the container) and destroyed when unbound.
if (config.REDIS_URL) {
  const url = config.REDIS_URL;
  container
    .bind<RedisClientType>(Token.REDIS_CLIENT)
    .toDynamicValue(async (context) =>
      connectRedis(url, await context.getAsync<Logger>(Token.LOGGER)),
    )
    .onDeactivation((client) => {
      client.destroy();
    });
}

// State that survives restarts with REDIS_URL; in memory otherwise.
container
  .bind(Token.KEY_VALUE_STORE)
  .toDynamicValue(async (context) =>
    config.REDIS_URL
      ? new RedisKeyValueStore(
          await context.getAsync<RedisClientType>(Token.REDIS_CLIENT),
        )
      : new InMemoryKeyValueStore(),
  );

// DonTorrent's starting domain: privtr.ee, then the stored one, then the seed
// (resolved once — `serve.ts` does it at startup); domains learned from 301s
// are stored back.
container
  .bind(Token.DONTORRENT_DOMAIN_RESOLVER)
  .toDynamicValue(async (context) => {
    const [http, store, logger] = await Promise.all([
      context.getAsync<HttpClient>(Token.SOURCE_HTTP_CLIENT),
      context.getAsync<KeyValueStore>(Token.KEY_VALUE_STORE),
      context.getAsync<Logger>(Token.LOGGER),
    ]);
    return new DonTorrentDomainResolver(
      http,
      store,
      config.DON_TORRENT_BASE_URL,
      logger,
    );
  });
container
  .bind(Token.DONTORRENT_DOMAIN)
  .toDynamicValue(async (context) =>
    (
      await context.getAsync<DonTorrentDomainResolver>(
        Token.DONTORRENT_DOMAIN_RESOLVER,
      )
    ).initialDomain(),
  );

// DonTorrent — source transport + a concurrency cap so a search's fan-out does
// not trip Cloudflare's 429s.
container.bind(Token.DONTORRENT_SCRAPPER).toDynamicValue(async (context) => {
  const [http, domain, domains, logger] = await Promise.all([
    context.getAsync<HttpClient>(Token.SOURCE_HTTP_CLIENT),
    context.getAsync<string>(Token.DONTORRENT_DOMAIN),
    context.getAsync<DonTorrentDomainResolver>(
      Token.DONTORRENT_DOMAIN_RESOLVER,
    ),
    context.getAsync<Logger>(Token.LOGGER),
  ]);
  return new DonTorrentScrapperLocalCache(
    new DonTorrentScrapper(
      new ConcurrencyLimitHttpClient(http, config.DON_TORRENT_MAX_CONCURRENCY),
      domain,
      logger,
      (learned) => void domains.remember(learned),
    ),
  );
});
container
  .bind(Token.DONTORRENT_WRAPPER)
  .toDynamicValue(DonTorrentWrapper.create);
container
  .bind(Token.DONTORRENT_LINKER)
  .toDynamicValue(async (context) =>
    config.DON_TORRENT_LINKS === "eager"
      ? new EagerDonTorrentLinker(
          await context.getAsync<DonTorrentWrapper>(Token.DONTORRENT_WRAPPER),
        )
      : new DeferredDonTorrentLinker(),
  );
container.bind(Token.TV_ADAPTER).toDynamicValue(DonTorrentTVAdapter.create);
container
  .bind(Token.MOVIE_ADAPTER)
  .toDynamicValue(DonTorrentMovieAdapter.create);

// EliteTorrent — source transport
container.bind(Token.ELITETORRENT_SCRAPPER).toDynamicValue(async (context) => {
  const [http, logger] = await Promise.all([
    context.getAsync<HttpClient>(Token.SOURCE_HTTP_CLIENT),
    context.getAsync<Logger>(Token.LOGGER),
  ]);
  return new EliteTorrentScrapper(http, config.ELITE_TORRENT_BASE_URL, logger);
});
container
  .bind(Token.MOVIE_ADAPTER)
  .toDynamicValue(EliteTorrentMovieAdapter.create);

container.bind(Token.LOGGER).toDynamicValue(LoggerPino.create);

// Domain
container.bind(Token.REQUEST_HANDLER).toDynamicValue(RequestHandler.create);
container
  .bind(Token.DONTORRENT_DOWNLOAD_HANDLER)
  .toDynamicValue(DonTorrentDownloadHandler.create);
