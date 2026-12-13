import type { DonTorrentFormat } from "./DonTorrentFormat.ts";
import { DonTorrentEpisodeMetadata } from "./DonTorrentEpisodeMetadata.ts";
import { EpisodeEntry } from "./EpisodeEntry.ts";

export type DonTorrentShowSeasonMetadata = {
  name: string;
  format: DonTorrentFormat;
  episodes: DonTorrentEpisodeMetadata[];
};

export function toEntry(
  episode: DonTorrentEpisodeMetadata,
  format: DonTorrentFormat,
) {
  return EpisodeEntry.parse(episode, format);
}
