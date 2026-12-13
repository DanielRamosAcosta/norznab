import type { ResolutionContext } from "inversify";
import { z } from "zod";
import { Token } from "../../Token.ts";
import type { DonTorrentWrapper } from "./DonTorrentWrapper.ts";
import type { Logger } from "../../services/Logger.ts";
import { LoggerNoop } from "../../services/LoggerNoop.ts";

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

/**
 * Resolves a deferred DonTorrent link when an \*arr grabs it: solves the PoW,
 * downloads the `.torrent` and hands its bytes back. Doing it here instead of
 * at search time costs one PoW per grab instead of one per search result —
 * DonTorrent caps downloads per IP and answers `captcha_required` past it.
 */
export class DonTorrentDownloadHandler {
  private readonly donTorrent: DonTorrentWrapper;
  private readonly logger: Logger;

  public static async create(context: ResolutionContext) {
    const [wrapper, logger] = await Promise.all([
      context.getAsync<DonTorrentWrapper>(Token.DONTORRENT_WRAPPER),
      context.getAsync<Logger>(Token.LOGGER),
    ]);
    return new DonTorrentDownloadHandler(wrapper, logger);
  }

  constructor(
    donTorrent: DonTorrentWrapper,
    logger: Logger = new LoggerNoop(),
  ) {
    this.donTorrent = donTorrent;
    this.logger = logger.forClass(DonTorrentDownloadHandler.name);
  }

  async handle(query: DonTorrentDownloadQuery): Promise<TorrentFile> {
    const { url, body } = await this.donTorrent.fetchTorrent(
      query.id,
      query.tabla,
    );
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
