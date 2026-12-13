import { describe, it, expect, vi } from "vitest";
import { DonTorrentWrapper } from "./DonTorrentWrapper.ts";
import { DonTorrentTVAdapter } from "./DonTorrentTVAdapter.ts";
import { DonTorrentMovieAdapter } from "./DonTorrentMovieAdapter.ts";
import {
  DeferredDonTorrentLinker,
  EagerDonTorrentLinker,
  type DonTorrentLinker,
} from "./DonTorrentLinker.ts";
import { SearchCriteriaEpisode, SearchCriteriaSeason } from "./Criterias.ts";
import type { DonTorrent } from "./client/DonTorrent.ts";
import { DonTorrentSearchResult } from "./client/models/DonTorrentSearchResult.ts";
import { DonTorrentEpisodeMetadata } from "./client/models/DonTorrentEpisodeMetadata.ts";
import { DonTorrentMediaType } from "./client/models/DonTorrentMediaType.ts";
import { DonTorrentFormat } from "./client/models/DonTorrentFormat.ts";
import type { DonTorrentShowSeasonMetadata } from "./client/models/DonTorrentShowSeasonMetadata.ts";
import type { DonTorrentMovieMetadata } from "./client/models/DonTorrentMovieMetadata.ts";
import { LoggerNoop } from "../../services/LoggerNoop.ts";
import type { Logger } from "../../services/Logger.ts";

// A minimal valid bencoded torrent: one 1024-byte file, one piece.
const TORRENT = Buffer.concat([
  Buffer.from(
    "d8:announce22:udp://tracker.test:1/a4:infod6:lengthi1024e4:name5:a.mkv12:piece lengthi16384e6:pieces20:",
  ),
  Buffer.alloc(20, 7),
  Buffer.from("ee"),
]);

function fakeScrapper(overrides: Partial<DonTorrent> = {}): DonTorrent {
  return {
    search: vi.fn(async () => ({
      items: [],
      meta: { page: 0, size: 0, hasNext: false },
    })),
    getShowSeasonMetadata: vi.fn(),
    getMovieMetadata: vi.fn(),
    contentToUrl: vi.fn(
      async (id: number, tabla: string) =>
        `https://dontorrent.test/descargar.php?type=${tabla}&filename=${id}.torrent`,
    ),
    download: vi.fn(async () => TORRENT),
    ...overrides,
  };
}

function wrapper(scrapper: DonTorrent) {
  return new DonTorrentWrapper(scrapper, async () => {});
}

function capturingLogger() {
  const errors: Array<[string, unknown]> = [];
  // LoggerNoop's forClass/forMethod return `this`, so the override survives.
  const logger: Logger = Object.assign(new LoggerNoop(), {
    error: (msg: string, obj?: unknown) => errors.push([msg, obj]),
  });
  return { logger, errors };
}

describe("DeferredDonTorrentLinker", () => {
  it("links to norznab's download endpoint without touching the network", async () => {
    const release = await new DeferredDonTorrentLinker().resolve(
      20501,
      "peliculas",
    );

    expect(release).toEqual({
      link: "/download/dontorrent?tabla=peliculas&id=20501",
      guid: "dontorrent:peliculas:20501",
    });
  });
});

describe("EagerDonTorrentLinker", () => {
  it("solves the PoW, downloads the torrent and returns a magnet with the exact size", async () => {
    const scrapper = fakeScrapper();
    const release = await new EagerDonTorrentLinker(wrapper(scrapper)).resolve(
      20501,
      "peliculas",
    );

    expect(scrapper.contentToUrl).toHaveBeenCalledWith(20501, "peliculas");
    expect(release.link).toMatch(/^magnet:\?xt=urn:btih:[0-9a-f]{40}/);
    expect(release.size).toBe(1024);
    // Same guid in both modes, so switching modes doesn't duplicate releases.
    expect(release.guid).toBe("dontorrent:peliculas:20501");
  });
});

const SEASON: DonTorrentShowSeasonMetadata = {
  name: "Breaking Bad",
  format: DonTorrentFormat.HDTV,
  episodes: [
    new DonTorrentEpisodeMetadata({
      contentId: 1,
      table: "series",
      title: "2x01 - Seven Thirty-Seven.",
      date: "2009-03-08",
    }),
    new DonTorrentEpisodeMetadata({
      contentId: 2,
      table: "series",
      title: "2x02 - Grilled.",
      date: "2009-03-15",
    }),
    new DonTorrentEpisodeMetadata({
      contentId: 3,
      table: "series",
      title: "título que no se puede parsear",
      date: "2009-03-22",
    }),
  ],
};

function seasonResult(path: string) {
  return new DonTorrentSearchResult(
    path,
    "Breaking Bad 2ª Temporada",
    DonTorrentMediaType.TV_SHOW,
  );
}

function tvAdapter(scrapper: DonTorrent, linker: DonTorrentLinker) {
  const { logger, errors } = capturingLogger();
  const adapter = new DonTorrentTVAdapter(wrapper(scrapper), linker, logger);
  return { adapter, errors };
}

describe("DonTorrentTVAdapter", () => {
  it("with deferred links returns the episodes without any PoW or download", async () => {
    const scrapper = fakeScrapper({
      search: vi.fn(async () => ({
        items: [seasonResult("/serie/1/bb-2")],
        meta: { page: 0, size: 1, hasNext: false },
      })),
      getShowSeasonMetadata: vi.fn(async () => SEASON),
    });
    const { adapter } = tvAdapter(scrapper, new DeferredDonTorrentLinker());

    const items = await adapter.findBy(
      new SearchCriteriaEpisode("Breaking Bad", 2, 1),
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      title: "Breaking Bad S02E01 HDTV",
      link: "/download/dontorrent?tabla=series&id=1",
      guid: "dontorrent:series:1",
      size: 0,
      season: 2,
      episode: 1,
    });
    expect(scrapper.contentToUrl).not.toHaveBeenCalled();
    expect(scrapper.download).not.toHaveBeenCalled();
  });

  it("drops (and logs) a failing episode and an unparseable row, keeping the rest", async () => {
    // A season search matches the packs: one is refused, the other resolves.
    const season: DonTorrentShowSeasonMetadata = {
      ...SEASON,
      episodes: [
        new DonTorrentEpisodeMetadata({
          contentId: 1,
          table: "series",
          title: "2x01 al 2x06.",
          date: "2009-03-08",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 4,
          table: "series",
          title: "Temporada 2 Completa",
          date: "2009-05-31",
        }),
        SEASON.episodes[2], // unparseable title
      ],
    };
    const scrapper = fakeScrapper({
      search: vi.fn(async () => ({
        items: [seasonResult("/serie/1/bb-2")],
        meta: { page: 0, size: 1, hasNext: false },
      })),
      getShowSeasonMetadata: vi.fn(async () => season),
    });
    const linker: DonTorrentLinker = {
      resolve: async (id, tabla) => {
        if (id === 1) throw new Error("captcha_required");
        return { link: `magnet:?id=${id}`, guid: `dontorrent:${tabla}:${id}` };
      },
    };
    const { adapter, errors } = tvAdapter(scrapper, linker);

    const items = await adapter.findBy(
      new SearchCriteriaSeason("Breaking Bad", 2),
    );

    expect(items.map((i) => i.guid)).toEqual(["dontorrent:series:4"]);
    // The refused pack and the unparseable row, each logged with its title.
    expect(errors).toHaveLength(2);
    expect(errors).toEqual(
      expect.arrayContaining([
        [
          "DonTorrent episode release failed",
          expect.objectContaining({ episode: "2x01 al 2x06." }),
        ],
        [
          "DonTorrent episode release failed",
          expect.objectContaining({
            episode: "título que no se puede parsear",
          }),
        ],
      ]),
    );
  });

  it("drops (and logs) a season page that fails, keeping the other results", async () => {
    const scrapper = fakeScrapper({
      search: vi.fn(async () => ({
        items: [seasonResult("/serie/1/broken"), seasonResult("/serie/2/ok")],
        meta: { page: 0, size: 2, hasNext: false },
      })),
      getShowSeasonMetadata: vi.fn(async (path: string) => {
        if (path === "/serie/1/broken") throw new Error("HTTP 503");
        return SEASON;
      }),
    });
    const { adapter, errors } = tvAdapter(
      scrapper,
      new DeferredDonTorrentLinker(),
    );

    const items = await adapter.findBy(
      new SearchCriteriaEpisode("Breaking Bad", 2, 2),
    );

    expect(items.map((i) => i.guid)).toEqual(["dontorrent:series:2"]);
    expect(errors).toContainEqual([
      "DonTorrent season page failed",
      expect.objectContaining({ path: "/serie/1/broken" }),
    ]);
  });
});

describe("DonTorrentMovieAdapter with deferred links", () => {
  const SHEET: DonTorrentMovieMetadata = {
    contentId: 20501,
    table: "peliculas",
    title: "Bohemian Rhapsody",
    year: 2018,
    format: DonTorrentFormat.BDREMUX_1080P,
    size: 29313144832,
    date: "2019-02-07",
  };

  function movieScrapper(sheet: DonTorrentMovieMetadata) {
    return fakeScrapper({
      search: vi.fn(async () => ({
        items: [
          new DonTorrentSearchResult(
            "/pelicula/20501/Bohemian-Rhapsody",
            "Bohemian Rhapsody",
            DonTorrentMediaType.MOVIE,
          ),
        ],
        meta: { page: 0, size: 1, hasNext: false },
      })),
      getMovieMetadata: vi.fn(async () => sheet),
    });
  }

  it("uses the sheet's size and date, with no PoW", async () => {
    const scrapper = movieScrapper(SHEET);
    const adapter = new DonTorrentMovieAdapter(
      wrapper(scrapper),
      new DeferredDonTorrentLinker(),
    );

    const [movie] = await adapter.findMovie("Bohemian Rhapsody");

    expect(movie).toMatchObject({
      link: "/download/dontorrent?tabla=peliculas&id=20501",
      guid: "dontorrent:peliculas:20501",
      size: 29313144832,
      pubDate: "Thu, 07 Feb 2019 00:00:00 GMT",
    });
    expect(scrapper.contentToUrl).not.toHaveBeenCalled();
  });

  it("falls back to an unknown size (0) when the sheet has none", async () => {
    const adapter = new DonTorrentMovieAdapter(
      wrapper(movieScrapper({ ...SHEET, size: null, date: null })),
      new DeferredDonTorrentLinker(),
    );

    const [movie] = await adapter.findMovie("Bohemian Rhapsody");

    expect(movie.size).toBe(0);
  });
});
