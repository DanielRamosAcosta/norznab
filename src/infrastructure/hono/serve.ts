import { serve } from "@hono/node-server";
import { app } from "./app.ts";
import { container } from "../container.ts";
import { config } from "../config.ts";
import { redactUrl } from "../redactUrl.ts";
import { Token } from "../../domain/Token.ts";
import type { Logger } from "../../domain/services/Logger.ts";
import { errorMessage } from "../../domain/utils/errorMessage.ts";

const PORT = 3000;

const logger = (await container.getAsync<Logger>(Token.LOGGER)).forClass(
  "Startup",
);

// What must work before taking traffic is resolved up front, so a fresh pod
// says what it loaded instead of staying silent until the first request:
// - the key-value store: with REDIS_URL set but Redis unreachable this
//   rejects and the process exits (a misconfiguration, not a degraded mode);
// - DonTorrent's starting domain (privtr.ee → stored → seed; never fails).
let donTorrentDomain: string;
try {
  await container.getAsync(Token.KEY_VALUE_STORE);
  donTorrentDomain = await container.getAsync<string>(Token.DONTORRENT_DOMAIN);
} catch (error) {
  logger.error("norznab failed to start", { err: errorMessage(error) });
  process.exit(1);
}

serve({ fetch: app.fetch, port: PORT }, (info) => {
  logger.info("norznab started", {
    port: info.port,
    redis: config.REDIS_URL
      ? { url: redactUrl(config.REDIS_URL), connected: true }
      : { connected: false, reason: "REDIS_URL not set (in-memory state)" },
    fallbackProxy: config.FALLBACK_PROXY_URL
      ? redactUrl(config.FALLBACK_PROXY_URL)
      : null,
    routeAdvisor: config.ROUTE_ADVISOR_URL
      ? redactUrl(config.ROUTE_ADVISOR_URL)
      : null,
    donTorrent: {
      domain: donTorrentDomain,
      links: config.DON_TORRENT_LINKS,
      maxConcurrency: config.DON_TORRENT_MAX_CONCURRENCY,
    },
    eliteTorrent: { baseUrl: config.ELITE_TORRENT_BASE_URL },
  });
});
