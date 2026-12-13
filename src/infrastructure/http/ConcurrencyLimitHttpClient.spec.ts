import { describe, it, expect } from "vitest";
import type { HttpClient } from "../../domain/http/HttpClient.ts";
import { ConcurrencyLimitHttpClient } from "./ConcurrencyLimitHttpClient.ts";

function slowTransport(ms: number) {
  let inFlight = 0;
  let maxInFlight = 0;
  const client: HttpClient = {
    async send(request) {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, ms));
      inFlight--;
      if (request.url.endsWith("/boom")) throw new Error("boom");
      return {
        status: 200,
        url: request.url,
        headers: {},
        body: Buffer.from(request.url),
      };
    },
  };
  return { client, max: () => maxInFlight };
}

describe("ConcurrencyLimitHttpClient", () => {
  it("never has more than `limit` requests in flight and answers each one", async () => {
    const { client, max } = slowTransport(5);
    const limited = new ConcurrencyLimitHttpClient(client, 2);

    const urls = Array.from({ length: 10 }, (_, i) => `https://a.test/${i}`);
    const responses = await Promise.all(
      urls.map((url) => limited.send({ url })),
    );

    expect(max()).toBe(2);
    expect(responses.map((r) => r.url)).toEqual(urls);
  });

  it("frees the slot when a request fails", async () => {
    const { client, max } = slowTransport(1);
    const limited = new ConcurrencyLimitHttpClient(client, 1);

    await expect(limited.send({ url: "https://a.test/boom" })).rejects.toThrow(
      "boom",
    );
    const after = await limited.send({ url: "https://a.test/ok" });

    expect(after.status).toBe(200);
    expect(max()).toBe(1);
  });

  it("rejects a limit below 1", () => {
    const { client } = slowTransport(0);
    expect(() => new ConcurrencyLimitHttpClient(client, 0)).toThrow();
  });
});
