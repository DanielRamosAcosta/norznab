import type { ResolutionContext } from "inversify";
import { Token } from "../../Token.ts";
import type { DonTorrent } from "./client/DonTorrent.ts";
import type { DonTorrentSearchResult } from "./client/models/DonTorrentSearchResult.ts";

// DonTorrent sits behind Cloudflare, so hammering it with back-to-back page
// requests invites a 429. A small gap between pages and a depth cap keep the
// pagination from turning into a burst.
const PAGE_DELAY_MS = 500;
const MAX_PAGES = 20;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export class DonTorrentWrapper {
  public static async create(context: ResolutionContext) {
    const scrapper = await context.getAsync<DonTorrent>(
      Token.DONTORRENT_SCRAPPER,
    );
    return new DonTorrentWrapper(scrapper);
  }

  private readonly scrapper: DonTorrent;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    scrapper: DonTorrent,
    sleep: (ms: number) => Promise<void> = defaultSleep,
  ) {
    this.scrapper = scrapper;
    this.sleep = sleep;
  }

  search(query: string, page = 0) {
    return this.scrapper.search(query, page);
  }

  async searchAll(query: string, page = 0): Promise<DonTorrentSearchResult[]> {
    const seen = new Set<string>();
    const items: DonTorrentSearchResult[] = [];

    for (let current = page; current < MAX_PAGES; current++) {
      if (current > page) {
        await this.sleep(PAGE_DELAY_MS);
      }
      const result = await this.scrapper.search(query, current);
      const fresh = result.items.filter((item) => !seen.has(item.path));
      fresh.forEach((item) => seen.add(item.path));
      items.push(...fresh);

      // Stop on the last page — or on a page that brings nothing new: the site
      // ignores `p` past its last page and just repeats it.
      if (!result.meta.hasNext || fresh.length === 0) {
        break;
      }
    }

    return items;
  }

  getShowMetadata(path: string) {
    return this.scrapper.getShowSeasonMetadata(path);
  }

  getMovieMetadata(path: string) {
    return this.scrapper.getMovieMetadata(path);
  }

  contentToUrl(contentId: number, table: string) {
    return this.scrapper.contentToUrl(contentId, table);
  }

  download(url: string) {
    return this.scrapper.download(url);
  }

  /** Solve the PoW for a release and download its `.torrent`. */
  async fetchTorrent(
    contentId: number,
    table: string,
  ): Promise<{ url: string; body: Buffer }> {
    const url = await this.scrapper.contentToUrl(contentId, table);
    return { url, body: await this.scrapper.download(url) };
  }
}
