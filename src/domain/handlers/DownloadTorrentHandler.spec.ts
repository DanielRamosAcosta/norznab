import { describe, it, expect, vi } from "vitest";
import {
  DonTorrentDownloadQuerySchema,
  DownloadTorrentHandler,
  NotATorrentError,
} from "./DownloadTorrentHandler.ts";
import { DonTorrentWrapper } from "../providers/dontorrent/DonTorrentWrapper.ts";
import type { DonTorrent } from "../providers/dontorrent/client/DonTorrent.ts";
import { DonTorrentDownloadUnavailableError } from "../providers/dontorrent/client/DonTorrentDownloadUnavailableError.ts";

function handler(overrides: Partial<DonTorrent>) {
  const scrapper = {
    contentToUrl: vi.fn(
      async () =>
        "https://dontorrent.test/descargar.php?type=peliculas&filename=163632_Dune--BDremux.torrent",
    ),
    download: vi.fn(async () => Buffer.from("d8:announce...e")),
    ...overrides,
  } as Partial<DonTorrent> as DonTorrent;
  return new DownloadTorrentHandler(new DonTorrentWrapper(scrapper));
}

describe("DonTorrentDownloadQuerySchema", () => {
  it("accepts the query of a deferred link", () => {
    expect(
      DonTorrentDownloadQuerySchema.parse({ tabla: "peliculas", id: "20501" }),
    ).toEqual({ tabla: "peliculas", id: 20501 });
  });

  it.each([
    [{ tabla: "peliculas" }],
    [{ tabla: "../etc", id: "1" }],
    [{ tabla: "peliculas", id: "-1" }],
    [{ tabla: "peliculas", id: "1", extra: "x" }],
  ])("rejects %j", (query) => {
    expect(DonTorrentDownloadQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe("DownloadTorrentHandler", () => {
  it("returns the torrent bytes named after the site's filename", async () => {
    const file = await handler({}).handleDonTorrent({
      tabla: "peliculas",
      id: 24626,
    });

    expect(file.filename).toBe("163632_Dune--BDremux.torrent");
    expect(file.body.toString()).toBe("d8:announce...e");
  });

  it("refuses bytes that are not a torrent (e.g. an HTML challenge)", async () => {
    await expect(
      handler({
        download: vi.fn(async () => Buffer.from("<html>captcha</html>")),
      }).handleDonTorrent({ tabla: "peliculas", id: 1 }),
    ).rejects.toBeInstanceOf(NotATorrentError);
  });

  it("lets a refused PoW through so the route can answer 503 + Retry-After", async () => {
    await expect(
      handler({
        contentToUrl: vi.fn(async () => {
          throw new DonTorrentDownloadUnavailableError({
            status: "captcha_required",
            waitMinutes: 15,
          });
        }),
      }).handleDonTorrent({ tabla: "peliculas", id: 1 }),
    ).rejects.toBeInstanceOf(DonTorrentDownloadUnavailableError);
  });
});
