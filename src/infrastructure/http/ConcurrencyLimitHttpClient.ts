import type {
  HttpClient,
  HttpRequest,
  HttpResponse,
} from "../../domain/http/HttpClient.ts";

/**
 * Decorator that caps how many requests are in flight at once; the rest wait
 * in FIFO order.
 *
 * DonTorrent sits behind Cloudflare: resolving every edition of a search in
 * parallel (page + PoW generate + validate + download each) bursts dozens of
 * requests and gets 429/403s. Capping it at the transport covers every fan-out
 * point (movies, TV, nested episode extraction) without the adapters knowing.
 */
export class ConcurrencyLimitHttpClient implements HttpClient {
  private readonly inner: HttpClient;
  private readonly limit: number;
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(inner: HttpClient, limit: number) {
    if (limit < 1) throw new Error(`limit must be >= 1, got ${limit}`);
    this.inner = inner;
    this.limit = limit;
  }

  async send(request: HttpRequest): Promise<HttpResponse> {
    await this.acquire();
    try {
      return await this.inner.send(request);
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) {
      next(); // hand the slot straight to the next waiter
    } else {
      this.active--;
    }
  }
}
