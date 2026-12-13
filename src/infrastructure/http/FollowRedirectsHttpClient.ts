import type {
  HttpClient,
  HttpRequest,
  HttpResponse,
} from "../../domain/http/HttpClient.ts";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Decorator that follows 3xx redirects on top of a transport that does not
 * (e.g. {@link QuicoHttp3Client}). The returned response carries the final
 * `url`, which is how a source notices it has moved to a new domain.
 *
 * Method and body are kept on every redirect except 303. Browsers turn a
 * POST into a GET on 301/302, but DonTorrent 301s its search POST to the new
 * domain and a GET there returns no results — keeping the POST is what makes
 * the first search after a domain change still work.
 */
export class FollowRedirectsHttpClient implements HttpClient {
  private readonly inner: HttpClient;
  private readonly maxRedirects: number;

  constructor(inner: HttpClient, maxRedirects = 5) {
    this.inner = inner;
    this.maxRedirects = maxRedirects;
  }

  async send(request: HttpRequest): Promise<HttpResponse> {
    let current = request;

    for (let hop = 0; ; hop++) {
      const response = await this.inner.send(current);
      const location = header(response, "location");

      if (!REDIRECT_STATUSES.has(response.status) || !location) {
        return response;
      }
      if (hop >= this.maxRedirects) {
        throw new Error(
          `Too many redirects (${this.maxRedirects}) starting at ${request.url}`,
        );
      }

      const url = new URL(location, current.url).href;
      current =
        response.status === 303
          ? { url, method: "GET", headers: current.headers }
          : { ...current, url };
    }
  }
}

function header(response: HttpResponse, name: string): string | undefined {
  const value = response.headers[name];
  return Array.isArray(value) ? value[0] : value;
}
