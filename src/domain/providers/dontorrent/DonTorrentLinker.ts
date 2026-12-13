import parseTorrent, { toMagnetURI } from "parse-torrent";
import type { DonTorrentWrapper } from "./DonTorrentWrapper.ts";

/** Path of norznab's own download endpoint for DonTorrent releases. */
export const DONTORRENT_DOWNLOAD_PATH = "/download/dontorrent";

/** What a search result needs to point at one DonTorrent release. */
export interface DonTorrentRelease {
  /** Magnet, or a norznab-relative path (`/download/…`) made absolute later. */
  link: string;
  /** Stable across searches and link modes: `dontorrent:<tabla>:<id>`. */
  guid: string;
  /** Exact size, when the torrent was fetched. */
  size?: number;
  /** Torrent creation date (RFC 822), when the torrent was fetched. */
  pubDate?: string;
}

/**
 * Turns a DonTorrent `(contentId, tabla)` into a release link. Two modes
 * (`DON_TORRENT_LINKS`):
 *
 * - {@link DeferredDonTorrentLinker} (default): no network at search time; the
 *   link points at norznab, which solves the PoW only when an \*arr grabs it.
 * - {@link EagerDonTorrentLinker}: solves the PoW and downloads the torrent for
 *   every result, to return a magnet with the exact size.
 */
export interface DonTorrentLinker {
  resolve(contentId: number, table: string): Promise<DonTorrentRelease>;
}

export function donTorrentGuid(contentId: number, table: string): string {
  return `dontorrent:${table}:${contentId}`;
}

export function donTorrentDownloadPath(
  contentId: number,
  table: string,
): string {
  const query = new URLSearchParams({ tabla: table, id: String(contentId) });
  return `${DONTORRENT_DOWNLOAD_PATH}?${query}`;
}

export class DeferredDonTorrentLinker implements DonTorrentLinker {
  async resolve(contentId: number, table: string): Promise<DonTorrentRelease> {
    return {
      link: donTorrentDownloadPath(contentId, table),
      guid: donTorrentGuid(contentId, table),
    };
  }
}

export class EagerDonTorrentLinker implements DonTorrentLinker {
  private readonly donTorrent: DonTorrentWrapper;

  constructor(donTorrent: DonTorrentWrapper) {
    this.donTorrent = donTorrent;
  }

  async resolve(contentId: number, table: string): Promise<DonTorrentRelease> {
    const url = await this.donTorrent.contentToUrl(contentId, table);
    const buffer = await this.donTorrent.download(url);
    const parsed = await parseTorrent(buffer);

    return {
      link: toMagnetURI(parsed),
      guid: donTorrentGuid(contentId, table),
      size: "length" in parsed ? (parsed.length ?? 0) : 0,
      pubDate: "created" in parsed ? parsed.created?.toUTCString() : undefined,
    };
  }
}
