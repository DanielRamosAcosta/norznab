import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { HttpConnectionError } from "../../domain/http/HttpConnectionError.ts";
import { UndiciHttpClient } from "./UndiciHttpClient.ts";

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/moved") {
      res.writeHead(301, { location: "https://new.test/" }).end();
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res
        .writeHead(429, { "content-type": "application/json" })
        .end(JSON.stringify({ method: req.method, body }));
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server.close());

describe("UndiciHttpClient", () => {
  it("returns any HTTP status (even 429) as a response, with method and body sent", async () => {
    const response = await new UndiciHttpClient().send({
      url: `${base}/x`,
      method: "POST",
      body: "valor=dune",
    });

    expect(response.status).toBe(429);
    expect(response.url).toBe(`${base}/x`);
    expect(JSON.parse(response.body.toString())).toEqual({
      method: "POST",
      body: "valor=dune",
    });
  });

  it("does not follow redirects", async () => {
    const response = await new UndiciHttpClient().send({
      url: `${base}/moved`,
    });

    expect(response.status).toBe(301);
    expect(response.headers.location).toBe("https://new.test/");
  });

  it("throws HttpConnectionError when nothing listens", async () => {
    const closed = createServer().listen(0, "127.0.0.1");
    await once(closed, "listening");
    const port = (closed.address() as AddressInfo).port;
    closed.close();

    await expect(
      new UndiciHttpClient().send({ url: `http://127.0.0.1:${port}/` }),
    ).rejects.toBeInstanceOf(HttpConnectionError);
  });
});
