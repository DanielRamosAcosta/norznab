import { serve } from "@hono/node-server";
import { app } from "./app.ts";
import { container } from "../container.ts";
import { Token } from "../../domain/Token.ts";

// Infrastructure that must work before taking traffic is resolved up front:
// if it can't (e.g. REDIS_URL set but Redis unreachable), this rejects, the
// process exits non-zero and the container crashes instead of half-working.
await container.getAsync(Token.KEY_VALUE_STORE);

serve({
  fetch: app.fetch,
  port: 3000,
});
