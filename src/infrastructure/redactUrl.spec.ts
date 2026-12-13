import { describe, it, expect } from "vitest";
import { redactUrl } from "./redactUrl.ts";

describe("redactUrl", () => {
  it("hides the password and keeps the rest", () => {
    expect(redactUrl("redis://user:secret@valkey:6379/5")).toBe(
      "redis://user:***@valkey:6379/5",
    );
    expect(redactUrl("http://:pw@proxy:8888")).toBe("http://:***@proxy:8888/");
  });

  it("leaves URLs without credentials as they are", () => {
    expect(redactUrl("redis://valkey.databases.svc.cluster.local:6379/5")).toBe(
      "redis://valkey.databases.svc.cluster.local:6379/5",
    );
  });
});
