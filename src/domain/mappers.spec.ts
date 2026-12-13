import { describe, it, expect } from "vitest";
import { getTorznabRssXml } from "./mappers.ts";
import type { TorznabItemMovie } from "./models/TorznabItemMovie.ts";

const ITEM: TorznabItemMovie = {
  type: "movie",
  title: "Bohemian Rhapsody (2018) 1080p BluRay",
  link: "/download/dontorrent?tabla=peliculas&id=20501",
  guid: "dontorrent:peliculas:20501",
  size: 29313144832,
  category: 2000,
  pubDate: "Thu, 07 Feb 2019 00:00:00 GMT",
};

describe("getTorznabRssXml", () => {
  it("makes norznab-relative links absolute against the request origin", () => {
    const xml = getTorznabRssXml([ITEM], "http://norznab.arr.svc:3000");

    const absolute =
      "http://norznab.arr.svc:3000/download/dontorrent?tabla=peliculas&amp;id=20501";
    expect(xml).toContain(`<link>${absolute}</link>`);
    expect(xml).toContain(`url="${absolute}"`);
    expect(xml).toContain("<guid>dontorrent:peliculas:20501</guid>");
  });

  it("leaves magnets untouched and falls back to the link as guid", () => {
    const magnet = "magnet:?xt=urn:btih:abc";
    const xml = getTorznabRssXml(
      [{ ...ITEM, link: magnet, guid: undefined }],
      "http://norznab.arr.svc:3000",
    );

    expect(xml).toContain(`<guid>${magnet}</guid>`);
    expect(xml).not.toContain("norznab.arr.svc");
  });
});
