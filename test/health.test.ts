import assert from "node:assert/strict";
import { test } from "node:test";
import { startApp } from "./helpers.ts";

test("GET /healthz says the service is alive", async (t) => {
  const { url } = await startApp(t);
  const res = await fetch(`${url}/healthz`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok", version: "local" });
});
