import type { ResolutionContext } from "inversify";
import { z } from "zod";
import { Token } from "../Token.ts";
import type { DonTorrentWrapper } from "../providers/dontorrent/DonTorrentWrapper.ts";
import type { Logger } from "../services/Logger.ts";
import { LoggerNoop } from "../services/LoggerNoop.ts";

/** Query of a deferred DonTorrent link (see `donTorrentDownloadPath`). */
export const DonTorrentDownloadQuerySchema = z
  .object({
    tabla: z.string().regex(/^[a-z_]+$/),
    id: z.coerce.number().int().positive(),
  })
  .strict();

export type DonTorrentDownloadQuery = z.infer<
  typeof DonTorrentDownloadQuerySchema
>;

export interface TorrentFile {
  filename: string;
  body: Buffer;
}

/** The downloaded bytes are not a torrent (e.g. an HTML challenge page). */
export class NotATorrentError extends Error {
  constructor(url: string, firstBytes: string) {
    super(
      `Expected a .torrent from ${url}, got: ${JSON.stringify(firstBytes)}`,
    );
    this.name = "NotATorrentError";
  }
}

/**
 * Resolves a deferred DonTorrent link when an \*arr grabs it: solves the PoW,
 * downloads the `.torrent` and hands its bytes back. Doing it here instead of
 * at search time costs one PoW per grab instead of one per search result —
 * DonTorrent caps downloads per IP and answers `captcha_required` past it.
 */
export class DownloadTorrentHandler {
  private readonly donTorrent: DonTorrentWrapper;
  private readonly logger: Logger;

  public static async create(context: ResolutionContext) {
    const [wrapper, logger] = await Promise.all([
      context.getAsync<DonTorrentWrapper>(Token.DONTORRENT_WRAPPER),
      context.getAsync<Logger>(Token.LOGGER),
    ]);
    return new DownloadTorrentHandler(wrapper, logger);
  }

  constructor(
    donTorrent: DonTorrentWrapper,
    logger: Logger = new LoggerNoop(),
  ) {
    this.donTorrent = donTorrent;
    this.logger = logger.forClass(DownloadTorrentHandler.name);
  }

  async handleDonTorrent(query: DonTorrentDownloadQuery): Promise<TorrentFile> {
    const url = await this.donTorrent.contentToUrl(query.id, query.tabla);
    const body = await this.donTorrent.download(url);

    // Bencoded torrents are dictionaries: they start with "d".
    if (body[0] !== 0x64) {
      throw new NotATorrentError(url, body.subarray(0, 40).toString("utf8"));
    }

    const filename =
      new URL(url).searchParams.get("filename") ??
      `dontorrent-${query.tabla}-${query.id}.torrent`;
    this.logger.info("DonTorrent torrent resolved", {
      tabla: query.tabla,
      id: query.id,
      filename,
      bytes: body.length,
    });
    return { filename, body };
  }
}
