/**
 * - `direct`: straight to the internet (HTTP/3 for the SNI-blocked sources).
 * - `proxy`: through the configured fallback HTTP proxy (e.g. gluetun or a
 *   LaLiga-aware proxy), which tunnels TCP and so dodges IP/SNI blocks.
 */
export type Route = "direct" | "proxy";

export type RouteOutcome = "ok" | "unreachable";

/**
 * Decides, per destination, whether a request goes direct or through the
 * proxy, and learns from what actually happened.
 */
export interface RouteDecider {
  decide(url: URL): Promise<Route>;
  report(url: URL, route: Route, outcome: RouteOutcome): void;
}
