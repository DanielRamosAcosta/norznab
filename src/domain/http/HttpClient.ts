export type HttpMethod = "GET" | "POST";

export interface HttpRequest {
  /** Absolute URL, e.g. `https://dontorrent.bargains/buscar`. */
  url: string;
  method?: HttpMethod;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

export interface HttpResponse {
  status: number;
  /**
   * URL that produced this response. Differs from the requested one when a
   * redirect was followed — that is how a source learns its new domain.
   */
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/**
 * Port every scraper talks to. Which transport sits behind it (HTTP/3 for the
 * SNI-blocked sources, plain TCP otherwise) is decided in the composition root,
 * never by the scraper itself.
 */
export interface HttpClient {
  send(request: HttpRequest): Promise<HttpResponse>;
}
