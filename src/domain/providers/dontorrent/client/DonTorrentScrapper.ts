import type { CheerioAPI } from "cheerio";
import * as cheerio from "cheerio";
import { parseDonTorrentMediaType } from "./models/DonTorrentMediaType.ts";
import { parseDonTorrentFormat } from "./models/DonTorrentFormat.ts";
import { DonTorrentSearchResult } from "./models/DonTorrentSearchResult.ts";
import type { DonTorrentShowSeasonMetadata } from "./models/DonTorrentShowSeasonMetadata.ts";
import { DonTorrentEpisodeMetadata } from "./models/DonTorrentEpisodeMetadata.ts";
import type { DonTorrentMovieMetadata } from "./models/DonTorrentMovieMetadata.ts";
import type {
  DonTorrentPageable,
  DonTorrentPageableMeta,
} from "./models/DonTorrentPageable.ts";
import type { DonTorrent } from "./DonTorrent.ts";
import { DonTorrentDownloadUnavailableError } from "./DonTorrentDownloadUnavailableError.ts";
import { NotATorrentError } from "./NotATorrentError.ts";
import { parseSpanishSize } from "../../utils/parseSpanishSize.ts";
import { BROWSER_USER_AGENT } from "../../utils/browserUserAgent.ts";
import type {
  HttpClient,
  HttpRequest,
  HttpResponse,
} from "../../../http/HttpClient.ts";
import type { Logger } from "../../../services/Logger.ts";
import { LoggerNoop } from "../../../services/LoggerNoop.ts";

/**
 * Scrapes DonTorrent through an injected {@link HttpClient}.
 *
 * DonTorrent is SNI-blocked on TCP from the NAS, so the composition root wires
 * it to HTTP/3 behind a redirect follower. The domain starts from the
 * configured seed and is updated in place whenever a response comes back from
 * a different origin (DonTorrent 301s every old domain to the current one).
 */
export class DonTorrentScrapper implements DonTorrent {
  private readonly http: HttpClient;
  private readonly logger: Logger;
  private readonly onDomainChange: (domain: string) => void;
  private baseUrl: string;

  constructor(
    http: HttpClient,
    baseUrl = "https://dontorrent.bargains",
    logger: Logger = new LoggerNoop(),
    /** Called with each new origin learned from a redirect (to persist it). */
    onDomainChange: (domain: string) => void = () => {},
  ) {
    this.http = http;
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.logger = logger.forClass(DonTorrentScrapper.name);
    this.onDomainChange = onDomainChange;
  }

  private url(pathOrName: string): string {
    return new URL(pathOrName, `${this.baseUrl}/`).href;
  }

  private async send(request: HttpRequest): Promise<HttpResponse> {
    const response = await this.http.send({
      ...request,
      headers: { "user-agent": BROWSER_USER_AGENT, ...request.headers },
    });
    this.observeDomain(response.url);
    if (response.status >= 400) {
      throw new Error(
        `DonTorrent ${request.method ?? "GET"} ${request.url} → HTTP ${response.status}`,
      );
    }
    return response;
  }

  private async html(request: HttpRequest): Promise<CheerioAPI> {
    return (await this.page(request)).$;
  }

  /** The page parsed, plus its raw HTML (comments included). */
  private async page(
    request: HttpRequest,
  ): Promise<{ $: CheerioAPI; raw: string }> {
    const raw = (await this.send(request)).body.toString("utf8");
    return { $: cheerio.load(raw), raw };
  }

  private async postJson<T>(path: string, payload: unknown): Promise<T> {
    const response = await this.send({
      url: this.url(path),
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    return JSON.parse(response.body.toString("utf8")) as T;
  }

  private observeDomain(responseUrl: string): void {
    let origin: string;
    try {
      origin = new URL(responseUrl).origin;
    } catch {
      this.logger.warn("DonTorrent response with unparseable url", {
        url: responseUrl,
      });
      return;
    }
    if (origin !== this.baseUrl) {
      this.logger.warn("DonTorrent domain changed", {
        from: this.baseUrl,
        to: origin,
      });
      this.baseUrl = origin;
      this.onDomainChange(origin);
    }
  }

  async search(
    query: string,
    page = 0,
  ): Promise<DonTorrentPageable<DonTorrentSearchResult>> {
    const form = new URLSearchParams();
    form.append("valor", query);
    form.append("Buscar", "Buscar");
    form.append("p", (page + 1).toString()); // API is 1-indexed

    const $ = await this.html({
      url: this.url("buscar"),
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });

    const items = this.extractSearchElements($);
    return {
      items,
      meta: this.extractPagableInfo($, items.length, page),
    };
  }

  private extractPagableInfo(
    $: CheerioAPI,
    size: number,
    page: number,
  ): DonTorrentPageableMeta {
    if (size === 0) {
      return { page, size, hasNext: false };
    }

    // With a single page of results the site renders no paginator at all.
    // An absent `li:last-child` must not read as "next enabled" (Cheerio's
    // hasClass on an empty set is false) — and since the site ignores `p` past
    // the last page, that used to re-fetch the same page MAX_PAGES times.
    const lastPageItem = $("nav.page-navigator li:last-child");
    const hasNext =
      lastPageItem.length > 0 && !lastPageItem.hasClass("disabled");

    return {
      page,
      size,
      hasNext,
    };
  }

  private extractSearchElements($: CheerioAPI) {
    return $("#buscador li.search-result")
      .toArray()
      .map((element) => {
        const $el = $(element);
        const $link = $el.find("a.search-result-link");
        const $badge = $el.find(".badge");
        const name = $link.text().trim().replace(/\.$/, "");

        const result = new DonTorrentSearchResult(
          $link.attr("href") || "",
          name,
          parseDonTorrentMediaType($badge.text().trim()),
        );

        return result;
      });
  }

  async getShowSeasonMetadata(
    path: string,
  ): Promise<DonTorrentShowSeasonMetadata> {
    const $ = await this.html({ url: this.url(path) });

    const name = $("h2.descargarTitulo").text().trim();
    const formatText = $("p:contains('Formato:')")
      .text()
      .replace("Formato:", "")
      .trim();
    const format = parseDonTorrentFormat(formatText);

    const episodes = $("table tbody tr")
      .toArray()
      .map((row) => {
        const $row = $(row);
        const $cells = $row.find("td");
        const title = $cells.eq(0).text().trim();
        const $downloadBtn = $cells.eq(1).find("[data-content-id]");
        const contentId = parseInt($downloadBtn.data("content-id") as string);
        const table = $downloadBtn.data("tabla") as string;
        const date = $cells.eq(2).text().trim();
        return new DonTorrentEpisodeMetadata({
          contentId,
          table,
          title,
          date,
        });
      });

    return { name, format, episodes };
  }

  async getMovieMetadata(path: string): Promise<DonTorrentMovieMetadata> {
    const { $, raw } = await this.page({ url: this.url(path) });
    const downloadButton = $("[data-content-id]").first();
    const contentId = parseInt(downloadButton.data("content-id") as string);
    const table = downloadButton.data("tabla") as string;
    const title = $("h1").text().trim();
    const year = parseInt($("p:contains('Año:') a").text().trim());
    const formatText = $("p:contains('Formato:')")
      .text()
      .replace(/.*Formato:\s*/i, "")
      .trim();
    const format = parseDonTorrentFormat(formatText);

    // Size and date are still in the sheet, but commented out
    // (`<!--<p><b>Tamaño:</b> 27,3 GB</p>-->`), so read the raw HTML: `.text()`
    // skips comments. Used when the torrent itself is not fetched (deferred
    // links); null if the site drops them.
    return {
      contentId,
      table,
      title,
      year,
      format,
      size: parseSpanishSize(raw),
      date: parseSheetDate(raw),
    };
  }

  async contentToUrl(contentId: number, table: string) {
    const challenge = await this.generateChallenge(contentId, table);
    const nonce = await this.computeProofOfWork(challenge, 3);
    const downloadPath = await this.validateChallenge(challenge, nonce);
    // The site returns the path relative to its own host ("/descargar.php?…");
    // older builds returned a protocol-relative "//host/…". Resolving against
    // the current domain handles both (it used to be `"http:" + path`, which
    // turned the relative form into the broken "http:/descargar.php…").
    return this.url(downloadPath);
  }

  private async generateChallenge(
    contentId: number,
    table: string,
  ): Promise<string> {
    const generateResult = await this.postJson<{
      success: boolean;
      challenge: string;
      error?: string;
    }>("api_validate_pow.php", {
      action: "generate",
      content_id: contentId,
      tabla: table,
    });

    if (!generateResult.success) {
      throw new Error(generateResult.error || "Error generando challenge");
    }

    return generateResult.challenge;
  }

  private async validateChallenge(challenge: string, nonce: number) {
    const data = await this.postJson<{
      success: boolean;
      download_url?: string;
      status?: string;
      error?: string;
      captcha_image?: string;
      message?: string;
      wait_minutes?: number;
    }>("api_validate_pow.php", {
      action: "validate",
      challenge: challenge,
      nonce: nonce,
    });

    if (!data.success || !data.download_url) {
      throw new DonTorrentDownloadUnavailableError({
        status: data.status,
        error: data.error,
        message: data.message,
        waitMinutes: data.wait_minutes,
      });
    }

    return data.download_url;
  }

  private async sha256(message: string) {
    const msgBuffer = new TextEncoder().encode(message);
    return await crypto.subtle.digest("SHA-256", msgBuffer);
  }

  private async computeProofOfWork(challenge: string, difficulty = 3) {
    let nonce = 0;
    const target = "0".repeat(difficulty);

    while (true) {
      const text = challenge + nonce;
      const hashBuffer = await this.sha256(text);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      if (hashHex.startsWith(target)) {
        return nonce;
      }
      nonce++;
    }
  }

  async download(url: string) {
    const { body } = await this.send({ url });
    // A 200 can still be an HTML challenge page: refuse it here, the one place
    // that knows the body must be a torrent (bencoded dictionaries start "d").
    if (body[0] !== 0x64) {
      throw new NotATorrentError(url, body.subarray(0, 40).toString("utf8"));
    }
    return body;
  }
}

/** `Fecha:</b> 2019-02-07` → the date as written (YYYY-MM-DD). */
export function parseSheetDate(html: string): string | null {
  const match = html.match(/Fecha:\s*(?:<\/b>)?\s*(\d{4}-\d{2}-\d{2})/i);
  return match ? match[1] : null;
}
