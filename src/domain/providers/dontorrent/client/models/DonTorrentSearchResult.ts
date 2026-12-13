import type { SearchCriteria } from "../../Criterias.ts";
import type { DonTorrentWrapper } from "../../DonTorrentWrapper.ts";
import type { DonTorrentLinker } from "../../DonTorrentLinker.ts";
import type { TorznabItemTV } from "../../../../models/TorznabItemTV.ts";
import type { Logger } from "../../../../services/Logger.ts";
import type { DonTorrentMediaType } from "./DonTorrentMediaType.ts";
import { isTVShow as typeIsTVShow } from "./DonTorrentMediaType.ts";
import { isMovie as typeIsMovie } from "./DonTorrentMediaType.ts";
import { EpisodeEntry } from "./EpisodeEntry.ts";
import { filterEmpty } from "../../../../utils/filterNull.ts";
import { ResultSeason } from "./ResultSeason.ts";

export class DonTorrentSearchResult {
  readonly path: string;
  readonly name: string;
  readonly type: DonTorrentMediaType;

  constructor(path: string, name: string, type: DonTorrentMediaType) {
    this.path = path;
    this.name = name;
    this.type = type;
  }

  isTVShow(): boolean {
    return typeIsTVShow(this.type);
  }

  isMovie(): boolean {
    return typeIsMovie(this.type);
  }

  includes(seasonNumber: number) {
    if (this.isMovie()) return false;
    return ResultSeason.parse(this.name).includes(seasonNumber);
  }

  /**
   * The season page's entries matching `criteria`, as Torznab items. An entry
   * that fails (unparseable row, a refused download in eager mode) is logged
   * and dropped — it must not sink the rest of the season.
   */
  async extract(
    donTorrent: DonTorrentWrapper,
    linker: DonTorrentLinker,
    criteria: SearchCriteria,
    logger: Logger,
  ): Promise<TorznabItemTV[]> {
    const showMetadata = await donTorrent.getShowMetadata(this.path);

    const items = await Promise.all(
      showMetadata.episodes.map(async (episode) => {
        try {
          const entry = EpisodeEntry.parse(episode, showMetadata.format);
          if (!entry.matches(criteria)) return null;
          return await entry.toTorznab(linker, criteria.name);
        } catch (error) {
          logger.error("DonTorrent episode release failed", {
            show: criteria.name,
            path: this.path,
            episode: episode.title,
            err: error,
          });
          return null;
        }
      }),
    );

    return filterEmpty(items);
  }
}
