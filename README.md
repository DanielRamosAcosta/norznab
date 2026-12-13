# Norznab

A [Torznab](https://torznab.github.io/spec-1.3-draft/index.html)-compatible
indexer for the \*arr stack (Radarr / Sonarr). It exposes a single `/api`
endpoint that searches a set of Spanish torrent sites and returns results in
Torznab XML, so Radarr/Sonarr can treat them as ordinary indexers.

Built with Hono on Node.js 24 (native TypeScript, ES modules).

## Sources

Each source is scraped by its own adapter:

| Source           | Content         | Transport     |
| ---------------- | --------------- | ------------- |
| **DonTorrent**   | movies + series | HTTP/3 (QUIC) |
| **EliteTorrent** | movies          | HTTP/3 (QUIC) |

### Why HTTP/3

Spanish ISPs block these sites by inspecting the SNI of the TLS handshake on
TCP: a plain HTTPS request is reset before it gets an answer. QUIC (UDP/443) is
not inspected, so norznab talks HTTP/3 to the torrent sites and gets through
**with no VPN or proxy** — this works out of the box. Metadata APIs (TMDB,
TVMaze) are not blocked and use plain HTTPS.

## One indexer per source (API key = source)

Norznab does **not** aggregate every source under a single indexer. Instead it
uses the Torznab **API key as a source selector**: a request only returns results
when its key exactly matches a source slug. A missing or unknown key returns
nothing.

So in Radarr/Sonarr you add **one Torznab indexer per source**, all pointing at
the same norznab server, each with a different API key:

| API key        | Queries      |
| -------------- | ------------ |
| `dontorrent`   | DonTorrent   |
| `elitetorrent` | EliteTorrent |

This keeps each source separate in the \*arr UI (independent enable/disable,
priority, history and failure handling), which works much better than one
combined indexer.

### Adding an indexer in Radarr/Sonarr

Settings → Indexers → Add → **Torznab** (Custom):

- **URL**: `http://<norznab-host>:3000/api`
- **API Key**: the source slug, e.g. `elitetorrent`
- **Categories**: Movies (2000) and/or TV (5000)

Repeat for each source you want, changing only the API Key.

## Running

```bash
npm install
npm start                 # serves on :3000

# or the full stack (norznab + Sonarr + Deluge)
docker compose up
```

## Configuration

Environment variables (see `src/infrastructure/config.ts`). Only
`TMDB_API_KEY` is required:

| Variable                      | Default                        | Notes                                                                                                                                  |
| ----------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `TMDB_API_KEY`                | _required_                     | Resolves tmdbid → title for searches                                                                                                   |
| `DON_TORRENT_BASE_URL`        | `https://dontorrent.bargains`  | Last-resort seed domain — see [DonTorrent domain](#dontorrent-domain)                                                                  |
| `DON_TORRENT_MAX_CONCURRENCY` | `2`                            | DonTorrent requests in flight (avoids Cloudflare 429/403)                                                                              |
| `DON_TORRENT_LINKS`           | `deferred`                     | `deferred` or `eager` — see [DonTorrent download links](#dontorrent-download-links)                                                    |
| `ELITE_TORRENT_BASE_URL`      | `https://www.elitetorrent.com` |                                                                                                                                        |
| `HTTP3_TIMEOUT_MS`            | `15000`                        | Per-request timeout of the HTTP/3 transport                                                                                            |
| `REDIS_URL`                   | _unset_                        | Optional Redis/Valkey (`redis://host:6379`) to remember the DonTorrent domain across restarts; if set, it must be reachable at startup |

Make sure outbound **UDP/443** is allowed (HTTP/3 runs over UDP).

### DonTorrent domain

DonTorrent keeps moving to new domains. At startup norznab picks one in this
order:

1. the **"Dominio Actual"** link on DonTorrent's official page,
   [privtr.ee/@DonTorrent](https://privtr.ee/@DonTorrent) (over HTTP/3 too);
2. the **last domain it saw**, if a `REDIS_URL` is configured (it is stored
   every time DonTorrent redirects to a new domain);
3. `DON_TORRENT_BASE_URL`.

While running, any redirect to a new domain is followed and remembered.

`REDIS_URL` is optional, but once set it is required: if Redis can't be reached
at startup, norznab exits with an error (so the container restarts and the
misconfiguration shows up) instead of silently running without it. If Redis
goes down later, norznab keeps serving and reconnects in the background.

### DonTorrent download links

DonTorrent hides each torrent behind a proof-of-work and **caps downloads per
IP** (past it, it answers `captcha_required`). So norznab doesn't fetch the
torrents while searching; by default (`DON_TORRENT_LINKS=deferred`) each result
links back to norznab itself:

```
http://<norznab-host>:3000/download/dontorrent?tabla=peliculas&id=20501
```

When Radarr/Sonarr grab a release, norznab solves the proof-of-work, downloads
the `.torrent` and returns it. One proof-of-work per grab instead of one per
search result — searches are much faster and the quota lasts.

- The link uses the same host the \*arr used to reach `/api`, so there is
  nothing to configure: if the \*arr can search, it can download.
- Sizes come from the site's sheet (approximate) for movies and are unknown for
  TV episodes. Radarr/Sonarr accept an unknown size and just skip their size
  limits for that release.
- If DonTorrent refuses the download (quota/captcha), norznab answers `503`
  with `Retry-After`; the \*arr marks the grab as failed and can try another
  release.

`DON_TORRENT_LINKS=eager` restores the old behaviour: every result is resolved
while searching and returned as a magnet with its exact size — slower searches
that burn the download quota much faster.

### Optional: getting through LaLiga blocks

During football matches, Spanish ISPs block whole Cloudflare IP ranges by
court order (LaLiga) — DonTorrent sits in one of them. That is an IP block, so
no protocol helps: the only way through is to leave from another IP, i.e. a
VPN. If you have one exposed as an HTTP proxy (for example
[gluetun](https://github.com/qdm12/gluetun) with `HTTPPROXY=on`), norznab can
fall back to it **only when needed**:

| Variable                    | Default  | Notes                                                                                                                                                |
| --------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FALLBACK_PROXY_URL`        | _unset_  | HTTP (CONNECT) proxy to use when a site is unreachable directly                                                                                      |
| `FALLBACK_PROXY_TIMEOUT_MS` | `30000`  | Per-request timeout through the proxy (VPNs are slow)                                                                                                |
| `ROUTE_BREAKER_OPEN_MS`     | `300000` | How long a host stays on the proxy after a direct failure before retrying                                                                            |
| `ROUTE_ADVISOR_URL`         | _unset_  | A [laliga-proxy](https://github.com/DanielRamosAcosta/laliga-proxy) status endpoint, to know about blocks ahead of time (needs `FALLBACK_PROXY_URL`) |

How it behaves:

- **Nothing set** — HTTP/3 direct only. Works every day except during a LaLiga
  block, when DonTorrent is unreachable.
- **`FALLBACK_PROXY_URL` only** — HTTP/3 direct by default. When a site stops
  answering (connection failure, never an HTTP error), the request is retried
  through the proxy and that site stays on the proxy for
  `ROUTE_BREAKER_OPEN_MS`; then direct is tried again. Each block costs one
  slow failed attempt (~15 s); sites that are not blocked stay on HTTP/3.
- **Plus `ROUTE_ADVISOR_URL`** — norznab asks
  [laliga-proxy](https://github.com/DanielRamosAcosta/laliga-proxy) which
  sites it would route through the VPN right now (`GET /v1/route?host=`), so
  blocked sites go to the proxy without failing first. If laliga-proxy is down,
  norznab falls back to the behaviour above.

Example with laliga-proxy in Kubernetes:

```bash
FALLBACK_PROXY_URL=http://laliga-proxy.arr.svc.cluster.local:8888
ROUTE_ADVISOR_URL=http://laliga-proxy.arr.svc.cluster.local:9090
```

> Use a proxy that tunnels through a VPN. A proxy that goes out through the
> same ISP connection doesn't help: TCP to these sites is SNI-blocked anyway.
> Plain `HTTPS_PROXY`/`NODE_USE_ENV_PROXY` is not supported on purpose — it
> only covers TCP and would send every request through the VPN, always.

### Startup log

Before taking traffic norznab connects to Redis (if configured) and resolves the
DonTorrent domain, then logs one `info` line, `norznab started`, with the
port, the Redis URL and whether it connected, the fallback proxy and route
advisor URLs (passwords masked) and the DonTorrent settings. If startup fails it
logs `norznab failed to start` and exits with code 1.

## Development

```bash
npm run test:unitary   # unit tests (*.spec.ts)
npm run typecheck      # tsc --noEmit
npm run format         # prettier
```
