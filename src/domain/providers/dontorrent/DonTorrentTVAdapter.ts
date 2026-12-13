import type { ResolutionContext } from "inversify";
import type { TorznabItemTV } from "../../models/TorznabItemTV.ts";
import type { DonTorrentWrapper } from "./DonTorrentWrapper.ts";
import type { DonTorrentLinker } from "./DonTorrentLinker.ts";
import { Token } from "../../Token.ts";
import { SearchCriteria } from "./Criterias.ts";
import type { TVAdapter } from "../TVAdapter.ts";
import { ProviderSource } from "../ProviderSource.ts";
import type { Logger } from "../../services/Logger.ts";
import { LoggerNoop } from "../../services/LoggerNoop.ts";

export class DonTorrentTVAdapter implements TVAdapter {
  readonly source = ProviderSource.DONTORRENT;

  private readonly donTorrent: DonTorrentWrapper;
  private readonly linker: DonTorrentLinker;
  private readonly logger: Logger;

  public static async create(context: ResolutionContext) {
    const [wrapper, linker, logger] = await Promise.all([
      context.getAsync<DonTorrentWrapper>(Token.DONTORRENT_WRAPPER),
      context.getAsync<DonTorrentLinker>(Token.DONTORRENT_LINKER),
      context.getAsync<Logger>(Token.LOGGER),
    ]);
    return new DonTorrentTVAdapter(wrapper, linker, logger);
  }

  constructor(
    donTorrent: DonTorrentWrapper,
    linker: DonTorrentLinker,
    logger: Logger = new LoggerNoop(),
  ) {
    this.donTorrent = donTorrent;
    this.linker = linker;
    this.logger = logger.forClass(DonTorrentTVAdapter.name);
  }

  async findBy(criteria: SearchCriteria): Promise<TorznabItemTV[]> {
    const results = await this.donTorrent.searchAll(criteria.name);
    const episodes = await Promise.all(
      results
        .filter((r) => r.isTVShow())
        .filter((r) => r.includes(criteria.season))
        .map((result) =>
          // A season page that fails must not sink the other seasons/editions.
          result
            .extract(this.donTorrent, this.linker, criteria, this.logger)
            .catch((error) => {
              this.logger.error("DonTorrent season page failed", {
                show: criteria.name,
                path: result.path,
                err: error,
              });
              return [];
            }),
        ),
    );
    return episodes.flat();
  }
}
