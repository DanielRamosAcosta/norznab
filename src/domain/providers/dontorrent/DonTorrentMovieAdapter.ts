import type { ResolutionContext } from "inversify";
import { filterEmpty } from "../../utils/filterNull.ts";
import type { DonTorrentWrapper } from "./DonTorrentWrapper.ts";
import type { DonTorrentLinker } from "./DonTorrentLinker.ts";
import { DonTorrentSearchResult } from "./client/models/DonTorrentSearchResult.ts";
import { Token } from "../../Token.ts";
import type { TorznabItemMovie } from "../../models/TorznabItemMovie.ts";
import { toTorznabFormat } from "./toTorznabFormat.ts";
import type { MovieAdapter } from "../MovieAdapter.ts";
import { ProviderSource } from "../ProviderSource.ts";
import { movieSearchTerm } from "../movieSearchTerm.ts";
import type { Logger } from "../../services/Logger.ts";
import { LoggerNoop } from "../../services/LoggerNoop.ts";

export class DonTorrentMovieAdapter implements MovieAdapter {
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
    return new DonTorrentMovieAdapter(wrapper, linker, logger);
  }

  constructor(
    donTorrent: DonTorrentWrapper,
    linker: DonTorrentLinker,
    logger: Logger = new LoggerNoop(),
  ) {
    this.donTorrent = donTorrent;
    this.linker = linker;
    this.logger = logger.forClass(DonTorrentMovieAdapter.name);
  }

  async findMovie(movieName: string): Promise<TorznabItemMovie[]> {
    const results = await this.donTorrent.searchAll(movieSearchTerm(movieName));
    const movies = results.filter((r) => r.isMovie());
    const moviesAndMeta = await Promise.all(
      movies.map((m) => this.extractMovie(movieName, m)),
    );

    return filterEmpty(moviesAndMeta);
  }

  private async extractMovie(
    movieName: string,
    result: DonTorrentSearchResult,
  ): Promise<TorznabItemMovie | null> {
    // A single bad edition (e.g. an unmapped format) must not sink the whole
    // search — drop it and keep the other editions.
    try {
      const metadata = await this.donTorrent.getMovieMetadata(result.path);
      const release = await this.linker.resolve(
        metadata.contentId,
        metadata.table,
      );
      const sheetDate = metadata.date
        ? new Date(`${metadata.date}T00:00:00Z`).toUTCString()
        : undefined;

      return {
        type: "movie",
        // Title with the source's real per-release name (result.name, scraped
        // from the results page) instead of the search query, so a sequel /
        // saga pack / different film keeps its own title and Radarr can tell
        // them apart. The site's HTML title parses cleanly in Radarr; the
        // torrent's own info.name does not (bracket-heavy, no year).
        title: `${result.name || movieName} (${metadata.year}) ${toTorznabFormat(metadata.format)}`,
        link: release.link,
        guid: release.guid,
        // Exact from the torrent when it was fetched (eager links), else the
        // sheet's approximate size; 0 (unknown) makes Radarr skip its check.
        size: release.size ?? metadata.size ?? 0,
        category: 2000,
        pubDate: release.pubDate ?? sheetDate ?? new Date().toUTCString(),
      };
    } catch (error) {
      this.logger.error("DonTorrent movie release failed", {
        movieName,
        path: result.path,
        err: error,
      });
      return null;
    }
  }
}
