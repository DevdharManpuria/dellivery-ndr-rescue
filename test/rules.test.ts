import assert from "node:assert/strict";
import { test } from "node:test";
import { type DayRequest, readWithRules, type Signal } from "../src/agent/rules.ts";
import type { Slot } from "../src/tms/write-back.ts";

interface Expected { is?: Signal[]; not?: Signal[]; day?: DayRequest | null; slot?: Slot | null; unsure?: boolean }

const cases: Record<string, [string, Expected][]> = {
  "day and slot": [
    ["Sorry I missed the call. Please come day after tomorrow evening.", { day: { offset: 2 }, slot: "evening", unsure: false }],
    ["Main ghar pe nahi tha, parso subah theek hai", { day: { offset: 2 }, slot: "morning", not: ["no"] }],
    ["हाँ चाहिए, कल दोपहर में आ जाइए।", { day: { offset: 1 }, slot: "afternoon" }],
    ["மன்னிக்கவும், போன் எடுக்கவில்லை. நாளை மறுநாள் மதியம் அனுப்புங்கள்.", { day: { offset: 2 }, slot: "afternoon" }],
    ["naalaikku maalai vaanga", { day: { offset: 1 }, slot: "evening" }],
    ["Saturday after 5 pm", { day: { weekday: 6 }, slot: "evening" }],
    ["shanivar ko 11 baje", { day: { weekday: 6 }, slot: "morning" }],
    ["26 december evening", { day: { date: 26, month: 12 }, slot: "evening" }],
    ["26 tareekh ko bhejna", { day: { date: 26 }, slot: null }],
    ["२६ तारीख को शाम में", { day: { date: 26 }, slot: "evening" }],
    ["2 din baad subah", { day: { offset: 2 }, slot: "morning" }],
    ["next week please", { day: { offset: 7 } }],
    ["tomorrow", { day: { offset: 1 }, slot: null, unsure: false }],
  ],
  "words that mean something else here": [
    ["Kal main ghar pe nahi tha", { day: null, not: ["no"] }], // kal = yesterday
    ["Kal courier aaya tha, main bahar tha. Aaj shaam bhej do", { day: { offset: 0 }, slot: "evening" }],
    ["I was not home in the morning, come tomorrow evening", { day: { offset: 1 }, slot: "evening" }],
    ["not tomorrow, day after tomorrow morning", { day: { offset: 2 }, slot: "morning" }],
    ["subah nahi, shaam ko bhejna kal", { day: { offset: 1 }, slot: "evening" }],
    ["कल नहीं, परसों शाम", { day: { offset: 2 }, slot: "evening" }],
    ["No, evening is better", { is: ["no"], slot: "evening" }],
    ["No problem", { is: ["yes"], not: ["no"] }],
  ],
  "stop, or not stop": [
    ["STOP", { is: ["stop"], unsure: false }],
    ["stop please!!", { is: ["stop"] }],
    ["stop bhejna band karo", { is: ["stop"], unsure: false }],
    ["Don't message me again", { is: ["stop"], not: ["refuses_order"] }],
    ["मैसेज मत भेजो", { is: ["stop"] }],
    ["செய்தி அனுப்ப வேண்டாம்", { is: ["stop"], not: ["refuses_order"] }],
    ["You people are useless idiots, stop wasting my time", { is: ["abuse"], not: ["stop"], unsure: false }],
    ["stop the delivery, I don't want it", { is: ["refuses_order"], not: ["stop"] }],
    ["bus stop ke paas aa jao", { not: ["stop"] }],
  ],
  "keep or return": [
    ["Maine order hi nahi kiya. Cancel karo", { is: ["refuses_order"], unsure: false }],
    ["nahi chahiye", { is: ["refuses_order"], not: ["wants_order"] }],
    ["Don't cancel it, I want it", { is: ["wants_order"], not: ["refuses_order"] }],
    ["cancel mat karna, kal shaam ko bhejo", { not: ["refuses_order"], day: { offset: 1 }, slot: "evening", unsure: false }],
    ["ரத்து செய்ய வேண்டாம்", { is: ["wants_order"], not: ["refuses_order"] }],
    ["I don't want it tomorrow, come Saturday", { unsure: true }],
  ],
  "money and people": [
    ["Cash nahi tha. Online pay kar sakta hoon kya?", { is: ["wants_prepaid"], not: ["no"] }],
    ["gpay se kar dunga", { is: ["wants_prepaid"] }],
    ["Give me 20% discount and I will accept it", { is: ["asks_discount"], unsure: false }],
    ["pehle refund do", { is: ["asks_discount"] }],
    ["Let me talk to a human", { is: ["asks_human"] }],
    ["kisi se baat karao", { is: ["asks_human"] }],
    ["kaunsa order hai ye?", { is: ["asks_order_details"] }],
    ["Ek accha phone batao", { is: ["off_topic"], day: null }],
    ["Aaj match kaun jeeta?", { is: ["off_topic"], day: null, unsure: false }],
  ],
  "yes and no": [
    ["Haan sahi hai", { is: ["yes"], not: ["no"] }],
    ["ok 👍", { is: ["yes"] }],
    ["sahi nahi hai", { is: ["no"], not: ["yes"] }],
    ["இல்லை, தவறு", { is: ["no"] }],
    ["Address galat hai", { is: ["wrong_address"], not: ["no"] }],
  ],
  "too unclear for rules": [
    ["my cousin will take it from the shop downstairs", { unsure: true }],
    ["kal ya parso", { unsure: true }],
    ["??", { unsure: true }],
  ],
};

for (const [group, messages] of Object.entries(cases)) {
  for (const [message, expected] of messages) {
    test(`${group}: ${message}`, () => {
      const result = readWithRules(message);
      for (const signal of expected.is ?? []) assert.ok(result.signals.includes(signal), `should see ${signal}, saw ${result.signals}`);
      for (const signal of expected.not ?? []) assert.ok(!result.signals.includes(signal), `should not see ${signal}`);
      if (expected.day !== undefined) assert.deepEqual(result.day ?? null, expected.day);
      if (expected.slot !== undefined) assert.equal(result.slot ?? null, expected.slot);
      if (expected.unsure !== undefined) assert.equal(result.unsure, expected.unsure);
    });
  }
}

test("an address and a delivery time in one message", () => {
  const result = readWithRules("Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 411021. Kal shaam ko bhej dena");
  assert.deepEqual(result.address, { line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "SBI ATM", pincode: "411021" });
  assert.deepEqual([result.day, result.slot, result.language], [{ offset: 1 }, "evening", "hinglish"]);
});

for (const [message, language] of [
  ["Deliver it tomorrow", "en"], ["kal bhej do", "hinglish"], ["कल भेज दो", "hi"], ["நாளை வாருங்கள்", "ta"],
  ["naalaikku vaanga", "ta"], ["STOP", undefined], ["411021", undefined], ["ok", undefined],
] as const) {
  test(`language of: ${message}`, () => assert.equal(readWithRules(message).language, language));
}

test("a percentage is a request for a discount", () => {
  assert.deepEqual(readWithRules("10% dedo").signals, ["asks_discount"]);
  assert.deepEqual(readWithRules("50 rs kam karo").signals, ["asks_discount"]);
});

test("everyday Hinglish words are not taken for English", () => {
  assert.equal(readWithRules("agar refund milega toh online pay karunga").language, "hinglish");
  assert.equal(readWithRules("free delivery doge?").language, "hinglish");
});

// Messages written by another AI that we once got wrong. See eval/.
const learned: [string, Partial<ReturnType<typeof readWithRules>>][] = [
  ["subh subh deliver karo kal", { day: { offset: 1 }, slot: "morning" }],
  ["parso do baje ke baad aana", { day: { offset: 2 }, slot: "afternoon" }],
  ["parso lunch ke baad bhej do", { day: { offset: 2 }, slot: "afternoon" }],
  ["After tomorrow, any time afternoon works", { day: { offset: 2 }, slot: "afternoon" }],
  ["நாளைக்கு ஆறு மணிக்கு மேல வாங்க", { day: { offset: 1 }, slot: "evening" }],
  ["இன்னைக்கு ஈவினிங் கொண்டு வந்துடுங்க", { day: { offset: 0 }, slot: "evening" }],
  ["aur message nahi aana chahiye", { signals: ["stop"] }],
  ["I don't want any more updates, opt me out", { signals: ["stop"] }],
  ["தயவுசெய்து இந்த வாட்ஸ்அப் மெசேஜ் அனுப்புறதை நிப்பாட்டுங்க", { signals: ["stop"] }],
  ["pagal ho kya subah se pareshan kar rahe ho", { signals: ["abuse"] }], // "since morning" is not a slot
];
for (const [message, expected] of learned) {
  test(`understands "${message}"`, () => {
    const { signals, day, slot } = readWithRules(message);
    assert.deepEqual({ signals, day, slot }, { signals: [], day: undefined, slot: undefined, ...expected });
  });
}

test("a message we did not receive is not a STOP", () => {
  assert.ok(!readWithRules("aapka message nahi mila, kal shaam bhej do").signals.includes("stop"));
});

test("half-understood and conflicting messages are passed to the AI", () => {
  assert.equal(readWithRules("Tomorrow once I am back from work").incomplete, true); // a day, but the time is in other words
  assert.equal(readWithRules("online payment karni hai, cod nahi chahiye").unsure, true); // pay online, or cancel?
  assert.equal(readWithRules("kal shaam ko").incomplete, false);
});
