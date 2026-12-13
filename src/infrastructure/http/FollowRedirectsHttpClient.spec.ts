import { describe, it, expect } from "vitest";
import type {
  HttpClient,
  HttpRequest,
  HttpResponse,
} from "../../domain/http/HttpClient.ts";
import { FollowRedirectsHttpClient } from "./FollowRedirectsHttpClient.ts";

type Route = (request: HttpRequest) => Omit<HttpResponse, "url">;

function fakeTransport(routes: Record<string, Route>) {
  const seen: HttpRequest[] = [];
  const client: HttpClient = {
    async send(request) {
      seen.push(request);
      const route = routes[request.url];
      if (!route) throw new Error(`no route for ${request.url}`);
      return { ...route(request), url: request.url };
    },
  };
  return { client, seen };
}

const redirect =
  (status: number, location: string): Route =>
  () => ({ status, headers: { location }, body: Buffer.alloc(0) });

const ok =
  (text: string): Route =>
  () => ({ status: 200, headers: {}, body: Buffer.from(text) });

describe("FollowRedirectsHttpClient", () => {
  it("returns non-redirect responses untouched", async () => {
    const { client } = fakeTransport({ "https://a.test/": ok("hi") });
    const response = await new FollowRedirectsHttpClient(client).send({
      url: "https://a.test/",
    });

    expect(response.status).toBe(200);
    expect(response.url).toBe("https://a.test/");
  });

  it("follows a cross-domain 301 and reports the final url", async () => {
    const { client } = fakeTransport({
      "https://old.test/buscar": redirect(301, "https://new.test/buscar"),
      "https://new.test/buscar": ok("results"),
    });

    const response = await new FollowRedirectsHttpClient(client).send({
      url: "https://old.test/buscar",
    });

    expect(response.url).toBe("https://new.test/buscar");
    expect(response.body.toString()).toBe("results");
  });

  it("keeps method and body on a 301 so a redirected POST search still works", async () => {
    const { client, seen } = fakeTransport({
      "https://old.test/buscar": redirect(301, "https://new.test/buscar"),
      "https://new.test/buscar": ok("results"),
    });

    await new FollowRedirectsHttpClient(client).send({
      url: "https://old.test/buscar",
      method: "POST",
      body: "valor=dune",
    });

    expect(seen[1]).toMatchObject({ method: "POST", body: "valor=dune" });
  });

  it("switches to GET without body on a 303", async () => {
    const { client, seen } = fakeTransport({
      "https://a.test/form": redirect(303, "/done"),
      "https://a.test/done": ok("done"),
    });

    await new FollowRedirectsHttpClient(client).send({
      url: "https://a.test/form",
      method: "POST",
      body: "x=1",
    });

    expect(seen[1]).toMatchObject({
      url: "https://a.test/done",
      method: "GET",
    });
    expect(seen[1].body).toBeUndefined();
  });

  it("resolves a relative Location against the current url", async () => {
    const { client } = fakeTransport({
      "https://a.test/x": redirect(302, "/y"),
      "https://a.test/y": ok("y"),
    });

    const response = await new FollowRedirectsHttpClient(client).send({
      url: "https://a.test/x",
    });

    expect(response.url).toBe("https://a.test/y");
  });

  it("gives up after maxRedirects hops", async () => {
    const { client } = fakeTransport({
      "https://a.test/loop": redirect(302, "https://a.test/loop"),
    });

    await expect(
      new FollowRedirectsHttpClient(client, 3).send({
        url: "https://a.test/loop",
      }),
    ).rejects.toThrow(/Too many redirects/);
  });
});
