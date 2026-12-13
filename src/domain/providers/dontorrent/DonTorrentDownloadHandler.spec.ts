import { describe, it, expect, vi } from "vitest";
import {
  DonTorrentDownloadHandler,
  DonTorrentDownloadQuerySchema,
} from "./DonTorrentDownloadHandler.ts";
import { DonTorrentWrapper } from "./DonTorrentWrapper.ts";
import type { DonTorrent } from "./client/DonTorrent.ts";
import { DonTorrentDownloadUnavailableError } from "./client/DonTorrentDownloadUnavailableError.ts";
import { DownloadUnavailableError } from "../../models/DownloadUnavailableError.ts";

function handler(overrides: Partial<DonTorrent>) {
  const scrapper = {
    contentToUrl: vi.fn(
      async () =>
        "https://dontorrent.test/descargar.php?type=peliculas&filename=163632_Dune--BDremux.torrent",
    ),
    download: vi.fn(async () => Buffer.from("d8:announce...e")),
    ...overrides,
  } as Partial<DonTorrent> as DonTorrent;
  return new DonTorrentDownloadHandler(new DonTorrentWrapper(scrapper));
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

describe("DonTorrentDownloadHandler", () => {
  it("returns the torrent bytes named after the site's filename", async () => {
    const file = await handler({}).handle({ tabla: "peliculas", id: 24626 });

    expect(file.filename).toBe("163632_Dune--BDremux.torrent");
    expect(file.body.toString()).toBe("d8:announce...e");
  });

  it("lets a refused PoW through as a DownloadUnavailableError with Retry-After seconds", async () => {
    const error = await handler({
      contentToUrl: vi.fn(async () => {
        throw new DonTorrentDownloadUnavailableError({
          status: "captcha_required",
          waitMinutes: 15,
        });
      }),
    })
      .handle({ tabla: "peliculas", id: 1 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DownloadUnavailableError);
    expect(error).toMatchObject({ retryAfterSeconds: 900 });
  });
});
