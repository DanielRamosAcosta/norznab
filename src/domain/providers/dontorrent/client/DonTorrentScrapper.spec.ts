import { describe, it, expect, vi } from "vitest";
import { DonTorrentScrapper, parseSheetDate } from "./DonTorrentScrapper.ts";
import { NotATorrentError } from "./NotATorrentError.ts";
import { DonTorrentDownloadUnavailableError } from "./DonTorrentDownloadUnavailableError.ts";
import type {
  HttpClient,
  HttpRequest,
  HttpResponse,
} from "../../../http/HttpClient.ts";
import type { Logger } from "../../../services/Logger.ts";
import { LoggerNoop } from "../../../services/LoggerNoop.ts";

// HttpClient falso: responde con `respond` y apunta cada petición en `seen`.
function fakeHttp(
  respond: (request: HttpRequest) => Partial<HttpResponse> & { body: Buffer },
) {
  const seen: HttpRequest[] = [];
  const http: HttpClient = {
    async send(request) {
      seen.push(request);
      return {
        status: 200,
        url: request.url,
        headers: {},
        ...respond(request),
      };
    },
  };
  return { http, seen };
}

const html = (text: string) => ({ body: Buffer.from(text, "utf8") });
const json = (value: unknown) => html(JSON.stringify(value));

// HTML que devuelve DonTorrent para una búsqueda sin resultados:
// el contenedor #buscador existe pero no tiene enlaces, y no hay
// paginador (nav.page-navigator). Reproduce el caso "Casanova".
const EMPTY_SEARCH_HTML = `
<html>
  <body>
    <div id="buscador">
      <p>No se han encontrado resultados.</p>
    </div>
  </body>
</html>`;

// HTML que devuelve DonTorrent para una búsqueda con resultados. Cada
// resultado es un li.search-result con el enlace en a.search-result-link,
// la categoría en el span.badge hermano del contenido y la calidad en
// span.search-result-format. El nombre del enlace trae un punto final.
const SEARCH_RESULTS_HTML = `
<html>
  <body>
    <div id="buscador">
      <div class="card"><div class="card-body" id="search-results">
        <ul class="search-results list-unstyled">
          <li class="search-result">
            <span class="search-result-content">
              <a href="/pelicula/20501/Bohemian-Rhapsody" class="search-result-link"><span>Bohemian</span> <span>Rhapsody</span>.</a>
              <span class="search-result-format">(BDremux-1080p)</span>
            </span>
            <span class="badge badge-primary">Película</span>
          </li>
          <li class="search-result">
            <span class="search-result-content">
              <a href="/serie/886/Breaking-Bad-1-Temporada" class="search-result-link">Breaking Bad 1ª Temporada</a>
              <span class="search-result-format">(HDTV)</span>
            </span>
            <span class="badge badge-primary">Serie</span>
          </li>
        </ul>
      </div></div>
    </div>
  </body>
</html>`;

describe("DonTorrentScrapper (búsqueda con resultados)", () => {
  it("extrae enlace, nombre y tipo de cada li.search-result", async () => {
    const { http, seen } = fakeHttp(() => html(SEARCH_RESULTS_HTML));

    const scrapper = new DonTorrentScrapper(http);
    const result = await scrapper.search("bohemian rhapsody");

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      path: "/pelicula/20501/Bohemian-Rhapsody",
      name: "Bohemian Rhapsody",
      type: "Película",
    });
    expect(result.items[1]).toMatchObject({
      path: "/serie/886/Breaking-Bad-1-Temporada",
      name: "Breaking Bad 1ª Temporada",
      type: "Serie",
    });
    expect(seen[0]).toMatchObject({
      url: "https://dontorrent.bargains/buscar",
      method: "POST",
      body: "valor=bohemian+rhapsody&Buscar=Buscar&p=1",
    });
  });

  it("marca hasNext cuando el paginador ofrece página siguiente", async () => {
    const page = SEARCH_RESULTS_HTML.replace(
      "</div>\n    </div>\n  </body>",
      `</div>
      <nav class="page-navigator">
        <ul class="pagination">
          <li class="page-item active"><span class="page-link">1</span></li>
          <li class="page-item">
            <button class="page-link" name="p" value="2" aria-label="Página siguiente"></button>
          </li>
        </ul>
      </nav>
    </div>
  </body>`,
    );

    const { http } = fakeHttp(() => ({ body: Buffer.from(page) }));

    const scrapper = new DonTorrentScrapper(http);
    const result = await scrapper.search("the");

    expect(result.meta.hasNext).toBe(true);
  });
});

describe("DonTorrentScrapper (una sola página de resultados)", () => {
  it("no marca hasNext cuando hay resultados pero no paginador", async () => {
    // Caso "Bohemian Rhapsody": 5 resultados, sin nav.page-navigator.
    const { http } = fakeHttp(() => html(SEARCH_RESULTS_HTML));

    const result = await new DonTorrentScrapper(http).search("bohemian");

    expect(result.items).toHaveLength(2);
    expect(result.meta.hasNext).toBe(false);
  });
});

describe("DonTorrentScrapper (búsqueda sin resultados)", () => {
  it("no debe marcar hasNext cuando no hay resultados ni paginador", async () => {
    const { http } = fakeHttp(() => html(EMPTY_SEARCH_HTML));

    const scrapper = new DonTorrentScrapper(http);
    const result = await scrapper.search("Casanova");

    expect(result.items).toHaveLength(0);
    expect(result.meta.size).toBe(0);
    // BUG: hoy hasNext===true porque nav.page-navigator li:last-child es un
    // set vacío de Cheerio y .hasClass("disabled") sobre vacío es false, así
    // que !false === true → searchAll pagina hasta el infinito.
    expect(result.meta.hasNext).toBe(false);
  });
});

const PAGE_HTML = `<html><body><div id="buscador"></div></body></html>`;

describe("DonTorrentScrapper (dominio dinámico)", () => {
  it("aprende el dominio nuevo cuando la respuesta llega de otro origin y enruta las siguientes peticiones a él", async () => {
    // Simula FollowRedirectsHttpClient: lo pedido a .channel acaba en .new.
    const { http, seen } = fakeHttp((request) => ({
      url: request.url.replace("dontorrent.channel", "dontorrent.new"),
      body: Buffer.from(PAGE_HTML),
    }));

    const warn = vi.fn();
    // LoggerNoop's forClass/forMethod return `this`, so the spy survives.
    const logger: Logger = Object.assign(new LoggerNoop(), { warn });

    const scrapper = new DonTorrentScrapper(
      http,
      "https://dontorrent.channel",
      logger,
    );

    await scrapper.search("foo");
    await scrapper.search("bar");

    expect(seen[0].url).toBe("https://dontorrent.channel/buscar");
    expect(seen[1].url).toBe("https://dontorrent.new/buscar");
    expect(warn).toHaveBeenCalledWith("DonTorrent domain changed", {
      from: "https://dontorrent.channel",
      to: "https://dontorrent.new",
    });
  });

  it("avisa a onDomainChange con cada dominio nuevo, una sola vez", async () => {
    const { http } = fakeHttp((request) => ({
      url: request.url.replace("dontorrent.channel", "dontorrent.new"),
      body: Buffer.from(PAGE_HTML),
    }));
    const learned: string[] = [];

    const scrapper = new DonTorrentScrapper(
      http,
      "https://dontorrent.channel",
      new LoggerNoop(),
      (domain) => learned.push(domain),
    );
    await scrapper.search("foo");
    await scrapper.search("bar");

    expect(learned).toEqual(["https://dontorrent.new"]);
  });

  it("lanza un error con el status cuando la respuesta es 4xx/5xx", async () => {
    const { http } = fakeHttp(() => ({ status: 503, body: Buffer.alloc(0) }));

    await expect(new DonTorrentScrapper(http).search("foo")).rejects.toThrow(
      /HTTP 503/,
    );
  });
});

describe("DonTorrentScrapper (descarga con proof-of-work)", () => {
  function powServer(downloadUrl: string) {
    return fakeHttp((request) => {
      const payload = JSON.parse(String(request.body)) as { action: string };
      return payload.action === "generate"
        ? json({ success: true, challenge: "abc" })
        : json({ success: true, download_url: downloadUrl });
    });
  }

  it("resuelve la ruta relativa que devuelve hoy el sitio contra el dominio actual", async () => {
    const { http, seen } = powServer(
      "/descargar.php?type=peliculas&filename=Dune--BDremux.torrent",
    );

    const url = await new DonTorrentScrapper(http).contentToUrl(
      24626,
      "peliculas",
    );

    expect(url).toBe(
      "https://dontorrent.bargains/descargar.php?type=peliculas&filename=Dune--BDremux.torrent",
    );
    expect(seen[0]).toMatchObject({
      url: "https://dontorrent.bargains/api_validate_pow.php",
      method: "POST",
    });
    expect(JSON.parse(String(seen[0].body))).toEqual({
      action: "generate",
      content_id: 24626,
      tabla: "peliculas",
    });
  });

  it("sigue aceptando el formato antiguo protocol-relative (//host/…)", async () => {
    const { http } = powServer("//cdn.dontorrent.test/torrents/x.torrent");

    const url = await new DonTorrentScrapper(http).contentToUrl(1, "series");

    expect(url).toBe("https://cdn.dontorrent.test/torrents/x.torrent");
  });

  it("falla con detalle cuando la validación del PoW no da download_url", async () => {
    const { http } = fakeHttp((request) => {
      const payload = JSON.parse(String(request.body)) as { action: string };
      return payload.action === "generate"
        ? json({ success: true, challenge: "abc" })
        : json({ success: false, status: "captcha", error: "rate limited" });
    });

    await expect(
      new DonTorrentScrapper(http).contentToUrl(1, "series"),
    ).rejects.toThrow(/captcha.*rate limited/);
  });

  it("download() rechaza lo que no es un torrent (p. ej. una página de reto)", async () => {
    const { http } = fakeHttp(() => html("<html>captcha</html>"));

    await expect(
      new DonTorrentScrapper(http).download(
        "https://dontorrent.bargains/descargar.php?x=1",
      ),
    ).rejects.toBeInstanceOf(NotATorrentError);
  });

  it("download() devuelve los bytes tal cual por el HttpClient inyectado", async () => {
    const { http, seen } = fakeHttp(() => ({
      body: Buffer.from("d8:announce"),
    }));

    const bytes = await new DonTorrentScrapper(http).download(
      "https://dontorrent.bargains/descargar.php?x=1",
    );

    expect(seen[0].url).toBe("https://dontorrent.bargains/descargar.php?x=1");
    expect(bytes.toString()).toBe("d8:announce");
  });
});

describe("datos comentados en la ficha (tamaño y fecha)", () => {
  // Tal cual viene hoy en la ficha: tamaño y fecha dentro de un comentario.
  const SHEET = `
    <p><b class="bold">Fecha:</b> 2019-02-07</p>-->
    <!--<p class="mb-0"><b class="bold">Tamaño:</b> 27,3 GB</p>--></div>`;

  it("lee la fecha", () => {
    expect(parseSheetDate(SHEET)).toBe("2019-02-07");
  });

  it("devuelve null cuando no está la fecha", () => {
    expect(parseSheetDate("<p>nada</p>")).toBeNull();
  });

  it("getMovieMetadata los incluye aunque estén comentados", async () => {
    const { http } = fakeHttp(() =>
      html(`<h1>Bohemian Rhapsody</h1>
        <p><b>Año:</b> <a>2018</a></p>
        <p><b>Formato:</b> BDremux-1080p</p>
        ${SHEET}
        <a data-content-id="20501" data-tabla="peliculas">Descargar</a>`),
    );

    const meta = await new DonTorrentScrapper(http).getMovieMetadata(
      "/pelicula/20501/Bohemian-Rhapsody",
    );

    expect(meta).toMatchObject({
      contentId: 20501,
      table: "peliculas",
      year: 2018,
      size: Math.round(27.3 * 1024 ** 3),
      date: "2019-02-07",
    });
  });
});

describe("DonTorrentScrapper (PoW rechazado)", () => {
  it("lanza DonTorrentDownloadUnavailableError con el tiempo de espera", async () => {
    const { http } = fakeHttp((request) => {
      const payload = JSON.parse(String(request.body)) as { action: string };
      return payload.action === "generate"
        ? json({ success: true, challenge: "abc" })
        : json({
            success: false,
            status: "captcha_required",
            message: "Completa la verificación para seguir descargando.",
            wait_minutes: 15,
          });
    });

    const error = await new DonTorrentScrapper(http)
      .contentToUrl(1, "series")
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DonTorrentDownloadUnavailableError);
    expect(error).toMatchObject({
      status: "captcha_required",
      waitMinutes: 15,
    });
  });
});
