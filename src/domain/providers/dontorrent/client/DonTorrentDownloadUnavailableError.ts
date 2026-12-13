import { DownloadUnavailableError } from "../../../models/DownloadUnavailableError.ts";

interface PowRefusal {
  status?: string;
  error?: string;
  message?: string;
  waitMinutes?: number;
}

/**
 * DonTorrent's proof-of-work validation answered without a `download_url` —
 * typically `captcha_required` once an IP has used up its download quota.
 */
export class DonTorrentDownloadUnavailableError extends DownloadUnavailableError {
  readonly status: string | undefined;
  /** How long the site says to wait, when it says. */
  readonly waitMinutes: number | undefined;

  constructor(params: PowRefusal) {
    super(
      "Error performing pow validation: " + JSON.stringify(params),
      (params.waitMinutes ?? 5) * 60,
    );
    this.name = "DonTorrentDownloadUnavailableError";
    this.status = params.status;
    this.waitMinutes = params.waitMinutes;
  }
}
