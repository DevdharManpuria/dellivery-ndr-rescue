import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { brandRules } from "../src/brands.ts";
import { countedText, describeEvent, duration, HANDOVER, percent, RESULT, rulesText, rupees, STATUS, waitingFor } from "../web/desk-words.ts";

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

test("numbers read like a person would say them", () => {
  assert.deepEqual([0.4, 45, 90, 3_540, 3_599, 7_200, 7_500].map(duration), ["1 s", "45 s", "2 min", "59 min", "1 h", "2 h", "2 h 5 min"]);
  assert.deepEqual([rupees(1.234), rupees(150_000, 0), rupees(0.145, 3)], ["₹1.23", "₹1,50,000", "₹0.145"]);
  assert.deepEqual([percent(1, 3), percent(0, 4), percent(4, 4)], ["33%", "0%", "100%"]);
  assert.equal(countedText({ customer: 33, practice: 1, test: 0 }), "Counted here: 33 customers, 1 practice order.");
  assert.equal(countedText({ customer: 0, practice: 0, test: 0 }), "Nothing to count yet.");
});

test("the numbers page has a group for every state, with the same words as the list", () => {
  assert.deepEqual(Object.entries(RESULT).sort(), Object.entries(STATUS).sort());
});

test("the settings of a brand fit in one line", () => {
  assert.equal(rulesText(brandRules("Plum")), "Friendly, no limits");
  assert.equal(rulesText({ tone: "formal", languages: ["en", "hi"], actions: ["address"] }), "Formal, only in English, Hindi, a person handles online payment, returns");
});
