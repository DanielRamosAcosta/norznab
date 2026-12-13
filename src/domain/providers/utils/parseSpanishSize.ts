const UNITS: Record<string, number> = {
  K: 1024,
  M: 1024 ** 2,
  G: 1024 ** 3,
  T: 1024 ** 4,
};

/**
 * First `Tamaño: <n> <K|M|G|T>B` in `text` (plain text or raw HTML — a `</b>`
 * between label and value is allowed) → bytes, or null when there is none.
 *
 * Spanish sites write decimals both ways: `27,3 GB` and `2.51 GB`. With a
 * comma present, dots are thousands separators (`1.024,5 MB`); without one, a
 * dot is the decimal point.
 */
export function parseSpanishSize(text: string): number | null {
  const match = text.match(
    /Tama(?:ñ|&ntilde;|n)o(?:<\/b>)?:?\s*(?:<\/b>)?\s*([\d.,]+)\s*([KMGT])B/i,
  );
  if (!match) return null;
  const raw = match[1];
  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw;
  const value = parseFloat(normalized);
  return Number.isFinite(value)
    ? Math.round(value * UNITS[match[2].toUpperCase()])
    : null;
}
