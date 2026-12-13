import { describe, it, expect } from "vitest";
import { parseSpanishSize } from "./parseSpanishSize.ts";

describe("parseSpanishSize", () => {
  it.each([
    // DonTorrent sheet, raw HTML (inside a comment), decimal comma
    [
      '<b class="bold">Tamaño:</b> 27,3 GB</p>-->',
      Math.round(27.3 * 1024 ** 3),
    ],
    // EliteTorrent page text, decimal point / trailing "s"
    ["Tamaño: 2.51 GB", Math.round(2.51 * 1024 ** 3)],
    ["Tamaño: 2 GBs", 2 * 1024 ** 3],
    ["<b>Tamaño</b>: 700 MB", 700 * 1024 ** 2],
    ["Tama&ntilde;o: 1.024,5 MB", Math.round(1024.5 * 1024 ** 2)],
    ["Tamano: 1 TB", 1024 ** 4],
  ])("%s", (text, bytes) => {
    expect(parseSpanishSize(text)).toBe(bytes);
  });

  it("returns null when there is no size", () => {
    expect(parseSpanishSize("<p>nada</p>")).toBeNull();
  });
});
