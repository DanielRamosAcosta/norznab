/**
 * DonTorrent refused to hand out a download: its proof-of-work validation
 * answered without a `download_url` — typically `captcha_required` once an IP
 * has used up its download quota. Retrying later (or from another IP) helps;
 * retrying right away does not.
 */
export class DonTorrentDownloadUnavailableError extends Error {
  readonly status: string | undefined;
  /** How long the site says to wait, when it says. */
  readonly waitMinutes: number | undefined;

  constructor(params: {
    status?: string;
    error?: string;
    message?: string;
    waitMinutes?: number;
  }) {
    super(
      "Error performing pow validation: " +
        JSON.stringify({
          status: params.status,
          error: params.error,
          message: params.message,
          waitMinutes: params.waitMinutes,
        }),
    );
    this.name = "DonTorrentDownloadUnavailableError";
    this.status = params.status;
    this.waitMinutes = params.waitMinutes;
  }
}
