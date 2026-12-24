import assert from "node:assert/strict";
import { test } from "node:test";
import { type AiReader, type AiReading, parseReading } from "../src/agent/ai.ts";
import { understand } from "../src/agent/understand.ts";

const context = { customer: { name: "Kavya Sharma", addressLine: "108, Civil Lines" }, question: "a new delivery time", expectsAddress: false };

function fakeAi(reading?: Partial<AiReading>) {
  const seen: string[] = [];
  const ai: AiReader = {
    read: async (message) => {
      seen.push(message);
      return reading && { signals: [], usage: { model: "fake", inputTokens: 1, outputTokens: 1 }, ...reading };
    },
  };
  return { ai, seen };
}

test("a clear message never reaches the AI", async () => {
  const { ai, seen } = fakeAi();
  const result = await understand("kal shaam ko bhej do", context, ai);
  assert.equal(result.slot, "evening");
  assert.deepEqual(seen, []);
});

test("an unclear message goes to the AI, without personal data", async () => {
  const { ai, seen } = fakeAi({ signals: ["asks_human"] });
  const result = await understand("kavya here, my cousin 9876543210 knows more", context, ai);
  assert.deepEqual(seen, ["[NAME] here, my cousin [PHONE] knows more"]);
  assert.deepEqual(result.signals, ["asks_human"]);
  assert.equal(result.ai?.model, "fake");
});

test("a reply to the address question never reaches the AI", async () => {
  const { ai, seen } = fakeAi();
  const result = await understand("Shanti Niwas, Boring Canal, Patna", { ...context, expectsAddress: true }, ai);
  assert.deepEqual(seen, []);
  assert.equal(result.unsure, true);
});

test("without any AI, the message is simply unclear", async () => {
  const { ai } = fakeAi(undefined);
  assert.equal((await understand("hmm let me see", context, ai)).unsure, true);
});

test("values we did not ask for are dropped from an AI answer", () => {
  const content = JSON.stringify({ signals: ["yes", "give_refund"], day: "someday", slot: "night", language: "fr" });
  const result = parseReading("m", { choices: [{ message: { content } }] });
  assert.deepEqual(result, { signals: ["yes"], usage: { model: "m", inputTokens: 0, outputTokens: 0 } });
});
