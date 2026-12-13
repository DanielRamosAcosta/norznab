import type {
  HttpClient,
  HttpRequest,
  HttpResponse,
} from "../../domain/http/HttpClient.ts";
import { HttpConnectionError } from "../../domain/http/HttpConnectionError.ts";
import type { Route, RouteDecider } from "../../domain/http/RouteDecider.ts";
import type { Logger } from "../../domain/services/Logger.ts";
import { LoggerNoop } from "../../domain/services/LoggerNoop.ts";

/**
 * Sends each request direct or through the proxy as the {@link RouteDecider}
 * says, and reports back what happened so it can learn.
 *
 * If the direct path is unreachable (an {@link HttpConnectionError} — never an
 * HTTP status) the same request is retried once through the proxy, so a stale
 * decision costs one failed attempt, not a failed search. A failure on the
 * proxy path is not retried direct: if the proxy was chosen, direct is either
 * known-bad or the proxy itself is down — both are worth surfacing.
 */
export class RoutingHttpClient implements HttpClient {
  private readonly decider: RouteDecider;
  private readonly clients: Record<Route, HttpClient>;
  private readonly logger: Logger;

  constructor(
    decider: RouteDecider,
    direct: HttpClient,
    proxy: HttpClient,
    logger: Logger = new LoggerNoop(),
  ) {
    this.decider = decider;
    this.clients = { direct, proxy };
    this.logger = logger.forClass(RoutingHttpClient.name);
  }

  async send(request: HttpRequest): Promise<HttpResponse> {
    const url = new URL(request.url);
    const route = await this.decider.decide(url);

    try {
      return await this.via(route, url, request);
    } catch (error) {
      if (route !== "direct" || !(error instanceof HttpConnectionError)) {
        throw error;
      }
      this.logger.warn("direct route unreachable, retrying through proxy", {
        host: url.host,
        err: error.message,
      });
      return await this.via("proxy", url, request);
    }
  }

  private async via(
    route: Route,
    url: URL,
    request: HttpRequest,
  ): Promise<HttpResponse> {
    try {
      const response = await this.clients[route].send(request);
      this.decider.report(url, route, "ok");
      return response;
    } catch (error) {
      if (error instanceof HttpConnectionError) {
        this.decider.report(url, route, "unreachable");
      }
      throw error;
    }
  }
}
