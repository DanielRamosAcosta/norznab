/**
 * A source refused to hand out a torrent for now (quota, captcha…). Retrying
 * later helps; the download route answers 503 with `Retry-After`.
 */
export class DownloadUnavailableError extends Error {
  readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = "DownloadUnavailableError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
