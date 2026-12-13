import type { HttpClient } from "../../http/HttpClient.ts";
import type { KeyValueStore } from "../../kv/KeyValueStore.ts";
import type { Logger } from "../../services/Logger.ts";
import { LoggerNoop } from "../../services/LoggerNoop.ts";
import { errorMessage } from "../../utils/errorMessage.ts";
import { BROWSER_USER_AGENT } from "../utils/browserUserAgent.ts";

/** DonTorrent's verified link page; its "Dominio Actual" is the live domain. */
export const DONTORRENT_PROFILE_URL = "https://privtr.ee/@DonTorrent";

const STORE_KEY = "dontorrent:domain";

/**
 * Picks the DonTorrent domain to start from, so a restart doesn't fall back to
 * a seed that may no longer redirect:
 *
 * 1. privtr.ee's "Dominio Actual" — authoritative, one request at startup;
 * 2. the last domain seen (KeyValueStore, survives restarts with Redis);
 * 3. the configured seed.
 *
 * Domains learned later from 301s are fed back through {@link remember}.
 * Every step can fail; none of them fails the startup.
 */
export class DonTorrentDomainResolver {
  private readonly http: HttpClient;
  private readonly store: KeyValueStore;
  private readonly seed: string;
  private readonly logger: Logger;
  private readonly profileUrl: string;

  constructor(
    http: HttpClient,
    store: KeyValueStore,
    seed: string,
    logger: Logger = new LoggerNoop(),
    profileUrl = DONTORRENT_PROFILE_URL,
  ) {
    this.http = http;
    this.store = store;
    this.seed = seed;
    this.logger = logger.forClass(DonTorrentDomainResolver.name);
    this.profileUrl = profileUrl;
  }

  async initialDomain(): Promise<string> {
    const fromProfile = await this.fromProfile();
    if (fromProfile) {
      this.logger.info("DonTorrent domain from privtr.ee", {
        domain: fromProfile,
      });
      await this.remember(fromProfile);
      return fromProfile;
    }

    const stored = await this.store.get(STORE_KEY).catch((error: unknown) => {
      this.logger.warn("could not read the stored DonTorrent domain", {
        err: errorMessage(error),
      });
      return null;
    });
    if (stored) {
      this.logger.info("DonTorrent domain from store", { domain: stored });
      return stored;
    }

    this.logger.info("DonTorrent domain from seed", { domain: this.seed });
    return this.seed;
  }

  /** Persist a domain learned at runtime (a 301 to a new origin). */
  async remember(domain: string): Promise<void> {
    await this.store.set(STORE_KEY, domain).catch((error: unknown) => {
      this.logger.warn("could not store the DonTorrent domain", {
        domain,
        err: errorMessage(error),
      });
    });
  }

  private async fromProfile(): Promise<string | null> {
    try {
      const response = await this.http.send({
        url: this.profileUrl,
        headers: { "user-agent": BROWSER_USER_AGENT },
      });
      if (response.status !== 200) {
        throw new Error(`HTTP ${response.status}`);
      }
      const domain = parseProfileDomain(response.body.toString("utf8"));
      if (!domain) throw new Error('no "Dominio Actual" link on the page');
      return domain;
    } catch (error) {
      this.logger.warn("could not resolve the DonTorrent domain on privtr.ee", {
        err: errorMessage(error),
      });
      return null;
    }
  }
}

/**
 * The page embeds its links as JSON:
 * `{"title":"Dominio Actual","url":"https:\/\/dontorrent.bargains",…}`.
 * Returns the https origin, or null if it is missing or not a URL.
 */
export function parseProfileDomain(html: string): string | null {
  const match = html.match(
    /"title"\s*:\s*"Dominio Actual"\s*,\s*"url"\s*:\s*"((?:[^"\\]|\\.)*)"/,
  );
  if (!match) return null;
  try {
    const url = new URL(JSON.parse(`"${match[1]}"`) as string);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}
