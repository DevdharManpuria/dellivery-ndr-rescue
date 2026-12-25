import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createAiReader } from "../src/agent/ai.ts";

const reading = { signals: ["asks_human"], day: "none", slot: "none", language: "en" };
const answer = () => Response.json({ choices: [{ message: { content: JSON.stringify(reading) } }], usage: { prompt_tokens: 500, completion_tokens: 80 } });
const busy = (seconds: number) => new Response("", { status: 429, headers: { "retry-after": String(seconds) } });

// Replaces the internet: `respond` decides what each model answers. Returns the models that were asked.
function fakeModels(respond: (model: string, calls: number) => Response): string[] {
  const asked: string[] = [];
  mock.method(globalThis, "fetch", async (_url: string, options: { body: string }) => {
    const { model } = JSON.parse(options.body) as { model: string };
    asked.push(model);
    return respond(model, asked.length);
  });
  mock.method(console, "error", () => {});
  return asked;
}

test("when one model is out of free calls, the next one answers, and the first is left alone", async (t) => {
  t.after(() => mock.restoreAll());
  const asked = fakeModels((model) => (model === "openai/gpt-oss-120b" ? busy(60) : answer()));
  const reader = createAiReader({ groq: "g", gemini: "m" });
  assert.deepEqual((await reader.read("hello", "which day?"))?.signals, ["asks_human"]);
  await reader.read("hello again", "which day?");
  assert.deepEqual(asked, ["openai/gpt-oss-120b", "gemini-3.5-flash-lite", "gemini-3.5-flash-lite"]);
});

test("when every model is busy for a moment, the message waits and still gets read", async (t) => {
  t.after(() => mock.restoreAll());
  const asked = fakeModels((_model, calls) => (calls <= 4 ? busy(0.05) : answer()));
  assert.ok(await createAiReader({ groq: "g", gemini: "m" }).read("hello", "which day?"));
  assert.equal(asked.length, 5);
});

test("when every model is out for long, the chat goes on without AI at once", async (t) => {
  t.after(() => mock.restoreAll());
  const asked = fakeModels(() => busy(3600));
  const started = Date.now();
  assert.equal(await createAiReader({ groq: "g", gemini: "m" }).read("hello", "which day?"), undefined);
  assert.equal(asked.length, 4);
  assert.ok(Date.now() - started < 1_000);
});

test("without AI keys nothing is sent anywhere", async (t) => {
  t.after(() => mock.restoreAll());
  const asked = fakeModels(answer);
  assert.equal(await createAiReader({}).read("hello", "which day?"), undefined);
  assert.equal(asked.length, 0);
});
