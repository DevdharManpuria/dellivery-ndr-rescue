import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { describeEvent, HANDOVER, waitingFor } from "../web/desk-words.ts";

// The code writes these names into the timeline. Each one must be a sentence on the screen, not a code.
test("every kind of event on the timeline has words", () => {
  const files = ["agent/conversation.ts", "agent/follow-up.ts", "tms/write-back.ts", "ndr-feed.ts", "desk/takeover.ts"];
  const code = files.map((file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")).join();
  const types = [...new Set(code.match(/\b[A-Z]+(?:_[A-Z]+)+\b/g))].filter((name) => !/^(REMINDER_HOURS|WAIT_MINUTES|CONTACT_WITHIN_HOURS|MAX_LENGTH|EVENT_NAMES)$/.test(name));
  assert.ok(types.length >= 13, types.join());
  for (const type of types) assert.notEqual(describeEvent({ type, detail: { date: "2026-12-26", slot: "evening" } })[0], type);
  for (const [, reason] of code.matchAll(/reason: "(\w+)"/g)) assert.ok(HANDOVER[reason!], reason);
});

test("dates on the timeline are the customer's days in India", () => {
  const detail = { date: "2026-12-28", slot: "morning" };
  assert.deepEqual(describeEvent({ type: "REATTEMPT_SCHEDULED", detail }), ["New delivery booked", "Monday 28 December, morning"]);
  assert.equal(waitingFor({ action: "reattempt", body: detail }), "New delivery: Monday 28 December, morning");
});
