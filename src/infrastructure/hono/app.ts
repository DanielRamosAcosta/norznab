import { Hono } from "hono";
import { ZodError } from "zod";
import { toXML } from "jstoxml";
import { pinoLogger } from "hono-pino";
import { requestId } from "hono/request-id";
import {
  TorznabErrorCode,
  type TorznabErrorCodeValue,
} from "../../domain/models/TorznabErrorCode.ts";
import { contextStorage } from "hono/context-storage";
import { ApiError } from "../../domain/models/ApiError.ts";
import { QuerySchema } from "../../domain/schemas/QuerySchema.ts";
import { container } from "../container.ts";
import { containerMiddleware } from "./middlewares/ContainerMiddleware.ts";
import { Token } from "../../domain/Token.ts";
import type { RequestHandler } from "../../domain/handlers/RequestHandler.ts";
import { loggerPinoOptions } from "../../domain/services/LoggerPinoOptions.ts";
import {
  DonTorrentDownloadQuerySchema,
  type DownloadTorrentHandler,
} from "../../domain/handlers/DownloadTorrentHandler.ts";
import { DonTorrentDownloadUnavailableError } from "../../domain/providers/dontorrent/client/DonTorrentDownloadUnavailableError.ts";
import { ProviderSource } from "../../domain/providers/ProviderSource.ts";

/** ASCII-only for `filename=`, the real name in RFC 5987 `filename*=`. */
function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\w.()\-]+/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export const app = new Hono()
  .use(contextStorage())
  .use("*", requestId()) // `Your request id is ${c.get('requestId')}`
  .use(containerMiddleware(container))
  .use(pinoLogger({ pino: loggerPinoOptions }))
  .get("/api", async (c) => {
    const params = QuerySchema.parse(c.req.query());

    const requestHandler = await c.var.container.getAsync<RequestHandler>(
      Token.REQUEST_HANDLER,
    );

    // Deferred download links are made absolute against the origin the \*arr
    // used to reach /api — reachable from it by definition.
    const xml = await requestHandler.handle(params, new URL(c.req.url).origin);

    return c.text(xml, 200, {
      "Content-Type": "application/xml; charset=UTF-8",
    });
  })
  .get("/download/:source", async (c) => {
    if (c.req.param("source") !== ProviderSource.DONTORRENT) {
      return c.text("Unknown source", 404);
    }
    const query = DonTorrentDownloadQuerySchema.safeParse(c.req.query());
    if (!query.success) {
      return c.text("Invalid download link", 400);
    }

    const handler = await c.var.container.getAsync<DownloadTorrentHandler>(
      Token.DOWNLOAD_TORRENT_HANDLER,
    );
    try {
      const file = await handler.handleDonTorrent(query.data);
      return c.body(new Uint8Array(file.body), 200, {
        "Content-Type": "application/x-bittorrent",
        "Content-Disposition": contentDisposition(file.filename),
      });
    } catch (error) {
      c.var.logger.error(error);
      const message = error instanceof Error ? error.message : String(error);
      // Quota / captcha: retrying later helps, so say when. The \*arr marks
      // the grab as failed and can try another release meanwhile.
      if (error instanceof DonTorrentDownloadUnavailableError) {
        return c.text(message, 503, {
          "Retry-After": String((error.waitMinutes ?? 5) * 60),
        });
      }
      return c.text(message, 502);
    }
  })
  .onError((error, c) => {
    c.var.logger.error(error);
    let code: TorznabErrorCodeValue = TorznabErrorCode.UNKNOWN_ERROR;
    let description = "Unknown error ocurred";

    if (error instanceof ZodError) {
      code = TorznabErrorCode.INCORRECT_PARAMETER;
      description =
        "Invalid parameters provided: " + error.issues.flatMap((i) => i.path);
    }

    if (error instanceof ApiError) {
      code = error.code;
      description = error.message;
    }

    return c.text(
      toXML(
        {
          error: {
            _attrs: {
              code,
              description,
            },
          },
        },
        {
          header: true,
          indent: "  ",
        },
      ),
      200,
      {
        "Content-Type": "application/xml; charset=UTF-8",
      },
    );
  });
