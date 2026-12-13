import type { DonTorrentFormat } from "./DonTorrentFormat.ts";
import type { DonTorrentEpisodeMetadata } from "./DonTorrentEpisodeMetadata.ts";

export type DonTorrentShowSeasonMetadata = {
  name: string;
  format: DonTorrentFormat;
  episodes: DonTorrentEpisodeMetadata[];
};
