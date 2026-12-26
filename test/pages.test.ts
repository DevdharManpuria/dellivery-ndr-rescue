import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startApp } from "./helpers.ts";

test("the pages load, with their scripts as plain JavaScript", async (t) => {
  const { url } = await startApp(t);
  for (const path of ["/", `/chat/${randomUUID()}`, "/desk", "/desk/NDR1-1", "/numbers", "/assets/style.css", "/assets/desk.css", "/assets/start.js", "/assets/chat.js", "/assets/desk.js", "/assets/numbers.js", "/assets/desk-words.js", "/assets/shared.js", "/assets/fonts/anek-latin.woff2"]) {
    const res = await fetch(url + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get("content-security-policy")!, /default-src 'self'/);
    if (path.endsWith(".js")) {
      const script = await res.text();
      assert.doesNotMatch(script, /from "\.\/.*\.ts"/, path); // browsers must load the .js version
      new Function(`return async () => {${script.replaceAll(/^import .*$/gm, "").replaceAll(/^export /gm, "").replaceAll(/^\{\};?$/gm, "")}}`);
    }
  }
});
