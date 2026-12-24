import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApp } from "../src/app.ts";

test("GET /healthz says the service is alive", async (t) => {
  const server = createApp().listen(0); // port 0 = any free port
  t.after(() => server.close());
  await once(server, "listening");

  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://localhost:${port}/healthz`);

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok", version: "local" });
});
