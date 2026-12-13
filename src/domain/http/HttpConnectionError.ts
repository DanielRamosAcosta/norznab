/**
 * The request never got an HTTP answer: DNS, TCP/QUIC connect, TLS reset,
 * timeout. Transports throw it so routing can tell "this path is unreachable"
 * (worth falling back to a proxy) from "the server answered" — any HTTP status,
 * even a 429 or a 5xx, means the path works and is returned, not thrown.
 */
export class HttpConnectionError extends Error {
  readonly url: string;

  constructor(url: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "HttpConnectionError";
    this.url = url;
  }
}
