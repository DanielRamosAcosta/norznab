/** The downloaded bytes are not a torrent (e.g. an HTML challenge page). */
export class NotATorrentError extends Error {
  constructor(url: string, firstBytes: string) {
    super(
      `Expected a .torrent from ${url}, got: ${JSON.stringify(firstBytes)}`,
    );
    this.name = "NotATorrentError";
  }
}
