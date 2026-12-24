import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDay, openSlots, today } from "../src/agent/delivery.ts";

// December 2026: the 24th is a Thursday, the 27th a Sunday. All times are Indian time.
const at = (time: string) => new Date(`2026-12-${time}+05:30`);
const thursday = at("24T10:00:00");
const friday = at("25T10:00:00");
const saturday = at("26T10:00:00");

const cases: [string, Parameters<typeof checkDay>, ReturnType<typeof checkDay>][] = [
  ["tomorrow", [{ offset: 1 }, thursday], { date: "2026-12-25" }],
  ["'parso' on a Friday is a Sunday, so offer Monday", [{ offset: 2 }, friday], { date: "2026-12-27", problem: "sunday", instead: "2026-12-28" }],
  ["'kal' on a Saturday is a Sunday, so offer Monday", [{ offset: 1 }, saturday], { date: "2026-12-27", problem: "sunday", instead: "2026-12-28" }],
  ["Monday is too far from Thursday, so offer Saturday", [{ offset: 3 }, thursday], { date: "2026-12-27", problem: "sunday", instead: "2026-12-26" }],
  ["next week is too far", [{ offset: 7 }, friday], { date: "2027-01-01", problem: "too_far", instead: "2026-12-28" }],
  ["the coming Saturday", [{ weekday: 6 }, thursday], { date: "2026-12-26" }],
  ["26 tareekh", [{ date: 26 }, thursday], { date: "2026-12-26" }],
  ["a date that has passed", [{ date: 20, month: 12 }, thursday], { date: "2026-12-20", problem: "past", instead: "2026-12-24" }],
  ["over the new year", [{ date: 2, month: 1 }, at("31T10:00:00")], { date: "2027-01-02" }],
  ["31 February does not exist", [{ date: 31, month: 2 }, thursday], undefined],
  ["today, when the last slot has started", [{ offset: 0 }, at("24T16:30:00")], { date: "2026-12-24", problem: "today_is_over", instead: "2026-12-25" }],
];
for (const [name, args, expected] of cases) {
  test(name, () => assert.deepEqual(checkDay(...args), expected));
}

test("slots that have started are not offered today", () => {
  assert.deepEqual(openSlots("2026-12-24", at("24T08:59:00")), ["morning", "afternoon", "evening"]);
  assert.deepEqual(openSlots("2026-12-24", at("24T14:00:00")), ["evening"]); // the TMS would accept "morning" here
  assert.deepEqual(openSlots("2026-12-25", at("24T14:00:00")), ["morning", "afternoon", "evening"]);
});

test("the day changes at midnight in India, not in London", () => {
  assert.equal(today(new Date("2026-12-24T18:29:00Z")), "2026-12-24");
  assert.equal(today(new Date("2026-12-24T18:30:00Z")), "2026-12-25");
});
