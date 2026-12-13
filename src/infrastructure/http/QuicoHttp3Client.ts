import quico from "quico";
import type {
  HttpClient,
  HttpRequest,
  HttpResponse,
} from "../../domain/http/HttpClient.ts";
import { HttpConnectionError } from "../../domain/http/HttpConnectionError.ts";
import type { Logger } from "../../domain/services/Logger.ts";
import { LoggerNoop } from "../../domain/services/LoggerNoop.ts";

/**
 * {@link HttpClient} over HTTP/3 (QUIC), for the SNI-blocked sources.
 *
 * The ISP resets any TCP TLS handshake whose plaintext SNI names a blocked
 * domain (DonTorrent, EliteTorrent, privtr.ee — verified from both the Mac and
 * the NAS). QUIC (UDP/443) is not inspected, so HTTP/3 reaches them directly.
 * Redirects are NOT followed — wrap it in {@link FollowRedirectsHttpClient}.
 */
export class QuicoHttp3Client implements HttpClient {
  private readonly timeout: number;
  private readonly retries: number;
  private readonly logger: Logger;
  private static counter = 0;
  private static lastRecycle = 0;
  private static lastActivity = 0;
  private static readonly RECYCLE_DEBOUNCE_MS = 5_000;
  // A QUIC connection left idle past the UDP/NAT timeout is silently dropped;
  // quico keeps reusing the dead socket and every request then stalls to the
  // timeout. Proactively reconnect after this much idle (a fresh handshake is
  // ~350ms vs a 15s stall). Kept well under observed NAT death (~150s).
  private static readonly IDLE_RECYCLE_MS = 30_000;

  constructor(
    timeout = 15_000,
    logger: Logger = new LoggerNoop(),
    retries = 2,
  ) {
    this.timeout = timeout;
    this.retries = retries;
    this.logger = logger.forClass(QuicoHttp3Client.name);
  }

  async send(request: HttpRequest): Promise<HttpResponse> {
    const id = ++QuicoHttp3Client.counter;
    let lastError: unknown;

    // Proactively drop connections idled past the NAT timeout so the first
    // request after a gap reconnects fresh instead of stalling on a dead socket.
    const now = Date.now();
    const idle = now - QuicoHttp3Client.lastActivity;
    QuicoHttp3Client.lastActivity = now;
    if (idle > QuicoHttp3Client.IDLE_RECYCLE_MS) {
      this.logger.debug("h3 idle recycle", { id, idleMs: idle });
      this.recycleConnections();
    }

    // quico's QUIC session to Cloudflare is fragile when cold / under fan-out
    // ("All protocols failed", multi-second stalls); a bounded retry recovers.
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        return await this.attempt(request, id, attempt);
      } catch (error) {
        lastError = error;
        if (attempt < this.retries) {
          const message =
            error instanceof Error ? error.message : String(error);
          this.logger.warn("h3 request retry", { id, attempt, err: message });
          // A timeout is the signature of a stale pooled QUIC connection (a
          // fresh process never stalls); recycle so the retry reconnects fresh.
          // Fast connection errors are transient cold-starts — just retry.
          if (message.includes("timed out")) {
            this.recycleConnections();
          }
          await delay(250 * (attempt + 1));
        }
      }
    }

    // quico only fails before an HTTP answer (connect, QUIC handshake,
    // timeout), so every final failure is a connection error.
    const message =
      lastError instanceof Error ? lastError.message : String(lastError);
    throw new HttpConnectionError(request.url, message, { cause: lastError });
  }

  /**
   * Tears down quico's global agent (its pooled QUIC connections).
   *
   * A long-lived quico session degrades over hours: pooled connections go stale
   * and every request stalls to the timeout, while a freshly started process is
   * fine. Dropping the agent forces the next request to reconnect, self-healing
   * the pool. Debounced so a concurrent burst of timeouts recycles once.
   */
  private recycleConnections(): void {
    const now = Date.now();
    if (
      now - QuicoHttp3Client.lastRecycle <
      QuicoHttp3Client.RECYCLE_DEBOUNCE_MS
    ) {
      return;
    }
    QuicoHttp3Client.lastRecycle = now;
    try {
      quico.globalAgent?.destroy?.();
      this.logger.warn("h3 recycled QUIC connections (stale pool recovery)");
    } catch (error) {
      this.logger.warn("h3 recycle failed", {
        err: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private attempt(
    request: HttpRequest,
    id: number,
    attempt: number,
  ): Promise<HttpResponse> {
    const method = request.method ?? "GET";
    const url = new URL(request.url);
    const startedAt = Date.now();
    const meta = {
      id,
      attempt,
      method,
      host: url.hostname,
      path: url.pathname + url.search,
    };
    this.logger.debug("h3 request →", meta);

    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];

      const headers: Record<string, string> = { ...request.headers };
      if (
        request.body !== undefined &&
        !Object.keys(headers).some((k) => k.toLowerCase() === "content-length")
      ) {
        headers["content-length"] = String(Buffer.byteLength(request.body));
      }

      const req = quico.request(
        {
          hostname: url.hostname,
          port: url.port ? Number(url.port) : undefined,
          path: url.pathname + url.search,
          method,
          headers,
        },
        (res) => {
          res.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
          res.on("end", () => {
            clearTimeout(timer);
            const body = Buffer.concat(chunks);
            this.logger.debug("h3 request ←", {
              ...meta,
              status: res.statusCode,
              httpVersion: res.httpVersion,
              bytes: body.length,
              ms: Date.now() - startedAt,
            });
            resolve({
              status: res.statusCode ?? 0,
              url: request.url,
              headers: res.headers,
              body,
            });
          });
          res.on("error", onError);
        },
      );

      const onError = (error: Error) => {
        clearTimeout(timer);
        this.logger.debug("h3 request ✗", {
          ...meta,
          ms: Date.now() - startedAt,
          err: error.message,
        });
        reject(error);
      };

      const timer = setTimeout(() => {
        req.abort();
        this.logger.warn("h3 request timed out", {
          ...meta,
          ms: Date.now() - startedAt,
        });
        reject(new Error(`HTTP/3 request timed out after ${this.timeout}ms`));
      }, this.timeout);

      req.on("error", onError);

      if (request.body !== undefined) {
        req.write(request.body);
      }
      req.end();
    });
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
