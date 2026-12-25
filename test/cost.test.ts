import assert from "node:assert/strict";
import { test } from "node:test";
import { costInRupees } from "../src/cost.ts";

test("a normal rescue costs well under the client's limit of 10 rupees", () => {
  const cost = costInRupees({ messagesSent: 4, inputTokens: 1_100, outputTokens: 160 }); // 4 messages, 2 of them read by an AI
  assert.ok(cost.messages > 0.5 && cost.messages < 0.6);
  assert.ok(cost.ai > 0.04 && cost.ai < 0.05);
  assert.equal(cost.total, cost.messages + cost.ai);
});
