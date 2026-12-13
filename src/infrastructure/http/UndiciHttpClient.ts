import { Agent, ProxyAgent, request, type Dispatcher } from "undici";
import type {
  HttpClient,
  HttpRequest,
  HttpResponse,
} from "../../domain/http/HttpClient.ts";
import { HttpConnectionError } from "../../domain/http/HttpConnectionError.ts";

export interface UndiciHttpClientOptions {
  /** HTTP proxy (CONNECT) to tunnel through, e.g. `http://laliga-proxy:8888`. */
  proxyUrl?: string;
  timeoutMs?: number;
  /** Override for tests (undici MockAgent). */
  dispatcher?: Dispatcher;
}

/**
 * {@link HttpClient} over plain TCP (HTTP/1.1) with undici, optionally through
 * an HTTP CONNECT proxy. Used as the proxied path for the blocked sources: the
 * tunnel ends past the ISP (VPN), so neither the SNI nor the IP block applies.
 * Redirects are NOT followed (undici `request` does not), like the HTTP/3 one.
 */
export class UndiciHttpClient implements HttpClient {
  private readonly dispatcher: Dispatcher;
  private readonly timeoutMs: number;

  constructor(options: UndiciHttpClientOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.dispatcher =
      options.dispatcher ??
      (options.proxyUrl ? new ProxyAgent(options.proxyUrl) : new Agent());
  }

  async send(req: HttpRequest): Promise<HttpResponse> {
    let response: Dispatcher.ResponseData;
    try {
      response = await request(req.url, {
        dispatcher: this.dispatcher,
        method: req.method ?? "GET",
        headers: req.headers,
        body: req.body,
        headersTimeout: this.timeoutMs,
        bodyTimeout: this.timeoutMs,
      });
    } catch (error) {
      throw new HttpConnectionError(
        req.url,
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }

    // Reading the body can still die mid-stream (reset, body timeout).
    let body: Buffer;
    try {
      body = Buffer.from(await response.body.arrayBuffer());
    } catch (error) {
      throw new HttpConnectionError(
        req.url,
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }

    return {
      status: response.statusCode,
      url: req.url,
      headers: response.headers,
      body,
    };
  }
}
