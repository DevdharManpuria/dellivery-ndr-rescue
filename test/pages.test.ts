import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startApp } from "./helpers.ts";

test("the pages load, with their scripts as plain JavaScript", async (t) => {
  const { url } = await startApp(t);
  for (const path of ["/", `/chat/${randomUUID()}`, "/assets/style.css", "/assets/start.js", "/assets/chat.js", "/assets/fonts/anek-latin.woff2"]) {
    const res = await fetch(url + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get("content-security-policy")!, /default-src 'self'/);
    if (path.endsWith(".js")) new Function(`return async () => {${(await res.text()).replaceAll(/^(import|export) .*$/gm, "")}}`);
  }
});
