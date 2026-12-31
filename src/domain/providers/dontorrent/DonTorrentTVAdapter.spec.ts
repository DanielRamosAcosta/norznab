import { describe, it, expect, beforeEach } from "vitest";
import { DonTorrentTVAdapter } from "./DonTorrentTVAdapter.ts";
import { DonTorrentWrapper } from "./DonTorrentWrapper.ts";
import { DonTorrentUnimplemented } from "./client/DonTorrentUnimplemented.ts";
import { DonTorrentSearchResult } from "./client/models/DonTorrentSearchResult.ts";
import { DonTorrentEpisodeMetadata } from "./client/models/DonTorrentEpisodeMetadata.ts";
import { DonTorrentMediaType } from "./client/models/DonTorrentMediaType.ts";
import { DonTorrentFormat } from "./client/models/DonTorrentFormat.ts";
import type { DonTorrentShowSeasonMetadata } from "./client/models/DonTorrentShowSeasonMetadata.ts";
import { SearchCriteriaEpisode, SearchCriteriaSeason } from "./Criterias.ts";
import { EagerDonTorrentLinker } from "./DonTorrentLinker.ts";

// A minimal valid bencoded torrent: one 1024-byte file, one piece.
const TORRENT = Buffer.concat([
  Buffer.from(
    "d8:announce22:udp://tracker.test:1/a4:infod6:lengthi1024e4:name5:a.mkv12:piece lengthi16384e6:pieces20:",
  ),
  Buffer.alloc(20, 7),
  Buffer.from("ee"),
]);

function episode(contentId: number, title: string, date: string) {
  return new DonTorrentEpisodeMetadata({
    contentId,
    table: "series",
    title,
    date,
  });
}

const SEASONS: Record<string, DonTorrentShowSeasonMetadata> = {
  "/serie/886/888/Breaking-Bad-1-Temporada": {
    name: "Breaking Bad - 1ª Temporada",
    format: DonTorrentFormat.HDTV,
    episodes: [
      episode(888, "1x01 - Piloto.", "2009-03-12"),
      episode(978, "1x02 - Gatos en el bolso…", "2009-03-20"),
    ],
  },
  "/serie/26686/26687/Breaking-Bad-1-Temporada-1080p": {
    name: "Breaking Bad - 1ª Temporada [1080p]",
    format: DonTorrentFormat.BLURAY_1080P,
    episodes: [episode(26687, "1x01 al 1x07.", "2015-10-23")],
  },
  "/serie/2727/2728/Breaking-Bad-2-Temporada": {
    name: "Breaking Bad - 2ª Temporada",
    format: DonTorrentFormat.HDTV,
    episodes: [
      episode(2728, "2x01 - Siete Treinta y siete.", "2009-09-30"),
      episode(2869, "2x02 - A la parrilla.", "2009-10-10"),
      episode(2870, "2x03 -", "2009-10-10"),
    ],
  },
};

/** DonTorrent with Breaking Bad's first two seasons (and its movie), offline. */
class DonTorrentFake extends DonTorrentUnimplemented {
  override async search() {
    const items = [
      new DonTorrentSearchResult(
        "/pelicula/21308/El-Camino-Una-pelcula-de-Breaking-Bad",
        "El Camino: Una película de Breaking Bad.",
        DonTorrentMediaType.MOVIE,
      ),
      ...Object.entries(SEASONS).map(
        ([path, { name }]) =>
          new DonTorrentSearchResult(path, name, DonTorrentMediaType.TV_SHOW),
      ),
    ];
    return { items, meta: { page: 0, size: items.length, hasNext: false } };
  }

  override async getShowSeasonMetadata(path: string) {
    return SEASONS[path];
  }

  override async contentToUrl(contentId: number, table: string) {
    return `https://dontorrent.test/torrents/${table}/${contentId}.torrent`;
  }

  override async download() {
    return TORRENT;
  }
}

describe("DonTorrentTVAdapter", () => {
  let adapter: DonTorrentTVAdapter;

  beforeEach(() => {
    // Eager links, so it checks magnets and sizes.
    const wrapper = new DonTorrentWrapper(new DonTorrentFake());
    adapter = new DonTorrentTVAdapter(
      wrapper,
      new EagerDonTorrentLinker(wrapper),
    );
  });

  it("finds a TV show episode", async () => {
    const criteria = new SearchCriteriaEpisode("Breaking Bad", 2, 1);
    const results = await adapter.findBy(criteria);

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      type: "tv",
      title: "Breaking Bad S02E01 HDTV",
      season: 2,
      episode: 1,
      category: 5000,
    });
    expect(results[0].link).toContain("magnet:");
    expect(results[0].size).toBeGreaterThan(0);
  });

  it("returns empty array when no matching season", async () => {
    const criteria = new SearchCriteriaEpisode("Breaking Bad", 8, 1);
    const results = await adapter.findBy(criteria);

    expect(results).toEqual([]);
  });

  it("returns empty array when no matching episode", async () => {
    const criteria = new SearchCriteriaEpisode("Breaking Bad", 2, 99);
    const results = await adapter.findBy(criteria);

    expect(results).toEqual([]);
  });

  it("finds TV show season pack", async () => {
    const criteria = new SearchCriteriaSeason("Breaking Bad", 1);
    const results = await adapter.findBy(criteria);

    expect(results.length).toBeGreaterThan(0);
    expect(results[0]).toMatchObject({
      type: "tv",
      category: 5000,
    });
    expect(results[0].title).toContain("Breaking Bad");
    expect(results[0].title).toContain("S01E01-S01E07");
    expect(results[0].link).toContain("magnet:");
    expect(results[0].size).toBeGreaterThan(0);
    expect(results[0].episode).toBeUndefined();
  });

  it("returns empty array when no matching season pack", async () => {
    const criteria = new SearchCriteriaSeason("Breaking Bad", 99);
    const results = await adapter.findBy(criteria);

    expect(results).toEqual([]);
  });
});
