import type { DonTorrentFormat } from "./DonTorrentFormat.ts";

export interface DonTorrentMovieMetadata {
  contentId: number;
  table: string;
  title: string;
  year: number;
  format: DonTorrentFormat;
  /** Approximate size in bytes from the sheet; null when absent. */
  size: number | null;
  /** Publication date (YYYY-MM-DD) from the sheet; null when absent. */
  date: string | null;
}
