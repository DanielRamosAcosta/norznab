import { describe, it, expect, beforeEach } from "vitest";
import { QuicoHttp3Client } from "../../../../infrastructure/http/QuicoHttp3Client.ts";
import { FollowRedirectsHttpClient } from "../../../../infrastructure/http/FollowRedirectsHttpClient.ts";
import { DonTorrentScrapper } from "./DonTorrentScrapper.ts";
import { DonTorrentEpisodeMetadata } from "./models/DonTorrentEpisodeMetadata.ts";

describe("DonTorrentScrapper", () => {
  const donTorrent = new DonTorrentScrapper(
    new FollowRedirectsHttpClient(new QuicoHttp3Client()),
  );

  describe("search", () => {
    it("a specific movie", async () => {
      const results = await donTorrent.search("La Princesa Mononoke");

      expect(results.meta).toEqual({
        page: 0,
        size: 2,
        hasNext: false,
      });

      // The site's order between same-named editions is not stable.
      expect(results.items).toHaveLength(2);
      expect(results.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "La Princesa Mononoke",
            path: "/pelicula/1964/La-Princesa-Mononoke",
            type: "Película",
          }),
          expect.objectContaining({
            name: "La Princesa Mononoke",
            path: "/pelicula/17971/La-Princesa-Mononoke-",
            type: "Película",
          }),
        ]),
      );
    });

    it("shows pagination info with lots of results", async () => {
      const results = await donTorrent.search("the");

      expect(results).toEqual({
        items: expect.any(Array),
        meta: {
          page: 0,
          size: 10,
          hasNext: true,
        },
      });
    });

    it("shows the last page of a big search", async () => {
      // Past the last page the site repeats it, so this survives new uploads.
      const results = await donTorrent.search("the", 500);

      expect(results).toEqual({
        items: expect.any(Array),
        meta: {
          page: 500,
          size: expect.any(Number),
          hasNext: false,
        },
      });
    });
  });

  it("getMovieMetadata", async () => {
    const path = "/pelicula/13047/Interstellar-FullBluRay";

    const metadata = await donTorrent.getMovieMetadata(path);

    expect(metadata).toEqual({
      contentId: 13047,
      table: "peliculas",
      title: "Interstellar (FullBluRay)",
      year: 2014,
      format: "BDremux-1080p",
      size: 45956150067,
      date: "2016-05-24",
    });
  });

  it("getMovieMetadata with DB", async () => {
    const path = "/pelicula/17842/Asesinato-en-el-Orient-Express";

    const metadata = await donTorrent.getMovieMetadata(path);

    expect(metadata.format).toEqual("BR-Screener");
  });

  it("getShowSeasonMetadata", async () => {
    const path = "/serie/2727/2728/Breaking-Bad-2-Temporada";

    const episodesMetadata = await donTorrent.getShowSeasonMetadata(path);

    expect(episodesMetadata).toEqual({
      name: "Breaking Bad - 2ª Temporada",
      format: "HDTV",
      episodes: [
        new DonTorrentEpisodeMetadata({
          contentId: 2728,
          table: "series",
          title: "2x01 - Siete Treinta y siete.",
          date: "2009-09-30",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 2869,
          table: "series",
          title: "2x02 - A la parrilla.",
          date: "2009-10-10",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 2870,
          table: "series",
          title: "2x03 -",
          date: "2009-10-10",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 2989,
          table: "series",
          title: "2x04 -",
          date: "2009-10-23",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3028,
          table: "series",
          title: "2x05 -",
          date: "2009-10-27",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3111,
          table: "series",
          title: "2x06 -",
          date: "2009-11-04",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3137,
          table: "series",
          title: "2x07 - Negro y azul",
          date: "2009-11-09",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3364,
          table: "series",
          title: "2x08 - Debo llamar a Saul.",
          date: "2009-12-06",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3365,
          table: "series",
          title: "2x09 - 4 días fuera.",
          date: "2009-12-06",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3366,
          table: "series",
          title: "2x10 - Arriba.",
          date: "2009-12-06",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3414,
          table: "series",
          title: "2x11 -",
          date: "2009-12-10",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3496,
          table: "series",
          title: "2x12 - Phoenix.",
          date: "2009-12-21",
        }),
        new DonTorrentEpisodeMetadata({
          contentId: 3604,
          table: "series",
          title: "2x13 -",
          date: "2010-01-03",
        }),
      ],
    });
  });
});
