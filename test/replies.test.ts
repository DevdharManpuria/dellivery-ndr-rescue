import assert from "node:assert/strict";
import { test } from "node:test";
import type { Language } from "../src/agent/language.ts";
import { choices, dayName, replies, rupees } from "../src/agent/replies/index.ts";

// Every sentence of a language, with sample values filled in.
function sentences(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return [value("A", "B", "C")];
  return Object.values(value as object).flatMap(sentences);
}

const SCRIPTS: Record<Language, RegExp> = {
  en: /^[^\p{Script=Devanagari}\p{Script=Tamil}]+$/u,
  hinglish: /^[^\p{Script=Devanagari}\p{Script=Tamil}]+$/u,
  hi: /\p{Script=Devanagari}/u,
  ta: /\p{Script=Tamil}/u,
};

for (const language of Object.keys(replies) as Language[]) {
  test(`${language}: every sentence uses the right script and fills in all its values`, () => {
    for (const sentence of sentences(replies[language])) {
      assert.match(sentence, SCRIPTS[language]);
      assert.doesNotMatch(sentence, /undefined/);
    }
  });
}

test("only the sentence that says no mentions discounts, refunds or anything free", () => {
  const promise = /discount|refund|cash ?back|\bfree\b|छूट|रिफंड|रिफ़ंड|मुफ़्त|मुफ्त|தள்ளுபடி|இலவச/i;
  for (const language of Object.keys(replies) as Language[]) {
    const { noDiscount, ...others } = replies[language];
    assert.match(noDiscount, promise);
    for (const sentence of sentences(others)) assert.doesNotMatch(sentence, promise);
  }
});

test("days, money and lists are written the Indian way", () => {
  assert.equal(dayName("2026-12-26", "en"), "Saturday 26 December");
  assert.equal(dayName("2026-12-26", "hi"), "शनिवार 26 दिसंबर");
  assert.equal(dayName("2026-12-26", "ta"), "டிசம்பர் 26 சனி");
  assert.equal(rupees(12499), "₹12,499");
  assert.equal(choices(["morning", "afternoon", "evening"], " or "), "morning, afternoon or evening");
});
