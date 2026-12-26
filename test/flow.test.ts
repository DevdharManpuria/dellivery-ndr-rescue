import assert from "node:assert/strict";
import { test } from "node:test";
import { type Memory, openConversation, type Order, takeTurn } from "../src/agent/flow.ts";
import type { Language } from "../src/agent/language.ts";
import { brandRules } from "../src/brands.ts";
import { readWithRules } from "../src/agent/rules.ts";
import type { Write, WriteResult } from "../src/tms/write-back.ts";

const friday = new Date("2026-12-25T10:00:00+05:30"); // so the 27th, "parso", is a Sunday
const order: Order = { reason: "CUSTOMER_NOT_REACHABLE", name: "Asha", brand: "boAt", rules: brandRules("boAt"), items: "Trimmer", amount: 499, isCod: true };

// Plays one whole conversation. It uses the word rules only, so the tests are fast and need no AI.
function chatAbout(changes: Partial<Order> = {}, options: { language?: Language; now?: Date; result?: WriteResult } = {}) {
  const { language = "en", now = friday, result = { status: "saved" } } = options;
  const about = { ...order, ...changes };
  const opening = openConversation(about, language, now);
  const chat = {
    memory: opening.memory as Memory,
    opening: opening.reply!,
    writes: [] as Write[],
    async say(message: string, at = now): Promise<string | undefined> {
      const tools = {
        isServiceable: async (pincode: string) => pincode !== "999999",
        write: async (write: Write) => (chat.writes.push(write), result),
      };
      const turn = await takeTurn(about, chat.memory, message, readWithRules(message), tools, at);
      chat.memory = turn.memory;
      return turn.reply;
    },
  };
  return chat;
}
const booking = (date: string, slot: string) => ({ action: "reattempt", body: { date, slot } });

test("nothing is written before the customer says yes", async () => {
  const chat = chatAbout();
  assert.match((await chat.say("Yes, tomorrow evening please"))!, /Saturday 26 December, evening\nIs this right/);
  assert.deepEqual(chat.writes, []);
  assert.match((await chat.say("Yes, correct"))!, /booked for Saturday 26 December, evening.*₹499 cash/);
  assert.deepEqual(chat.writes, [booking("2026-12-26", "evening")]);
  assert.equal(chat.memory.outcome, "rescheduled");
});

test("a yes with a 'but' is not a yes", async () => {
  const chat = chatAbout();
  await chat.say("Kal shaam ko aao");
  await chat.say("Haan par kal main ghar pe nahi hoon");
  assert.deepEqual(chat.writes, []);
});

test("the customer corrects us before confirming", async () => {
  const chat = chatAbout();
  await chat.say("tomorrow evening");
  assert.match((await chat.say("no, morning"))!, /Saturday 26 December, morning/);
  await chat.say("ok");
  assert.deepEqual(chat.writes, [booking("2026-12-26", "morning")]);
});

test("missing details are asked for one by one", async () => {
  const chat = chatAbout();
  assert.match((await chat.say("evening"))!, /Friday 25 December, Saturday 26 December or Monday 28 December/); // no Sunday
  assert.match((await chat.say("monday"))!, /Monday 28 December, evening/);
});

test("Sunday is refused and Monday offered", async () => {
  const chat = chatAbout({}, { language: "hinglish" });
  assert.match((await chat.say("Parso subah aa jao"))!, /Sunday ko delivery nahi karte.*Monday 28 December, subah/s);
  await chat.say("haan");
  assert.deepEqual(chat.writes, [booking("2026-12-28", "morning")]);
});

test("asking for Sunday twice does not book the Monday", async () => {
  const chat = chatAbout();
  await chat.say("sunday evening");
  await chat.say("I said sunday evening");
  assert.deepEqual(chat.writes, []);
});

test("a slot that passes before the yes is not booked", async () => {
  const chat = chatAbout();
  await chat.say("today afternoon"); // at 10 AM this is still possible
  assert.match((await chat.say("yes", new Date("2026-12-25T13:00:00+05:30")))!, /too late for this afternoon.*evening/s);
  assert.deepEqual(chat.writes, []);
});

test("changing the time after booking makes a second booking for the same day", async () => {
  const chat = chatAbout();
  await chat.say("tomorrow evening");
  await chat.say("yes");
  assert.match((await chat.say("make it morning"))!, /Saturday 26 December, morning/);
  await chat.say("yes");
  assert.deepEqual(chat.writes, [booking("2026-12-26", "evening"), booking("2026-12-26", "morning")]);
  assert.match((await chat.say("thanks"))!, /booked for Saturday 26 December, morning/);
});

test("a new address is saved, then we ask for a day", async () => {
  const chat = chatAbout({ reason: "ADDRESS_ISSUE" });
  assert.match(chat.opening, /house number and street, a landmark nearby, 6-digit pincode/);
  assert.match((await chat.say("Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 41102"))!, /41102 is not a correct.*send: 6-digit pincode\.$/);
  assert.match((await chat.say("411021"))!, /Flat 302, Shanti Apartments, Sector 21\. Landmark: SBI ATM\. Pincode: 411021/);
  assert.match((await chat.say("Yes, correct"))!, /address is saved.*Which day/);
  assert.deepEqual(chat.writes, [
    { action: "address", body: { line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "SBI ATM", pincode: "411021" } },
  ]);
  await chat.say("tomorrow morning");
  await chat.say("yes");
  assert.deepEqual(chat.writes[1], booking("2026-12-26", "morning"));
});

test("an address can come in pieces, and a wrong part can be fixed", async () => {
  const chat = chatAbout({ reason: "ADDRESS_ISSUE" });
  assert.match((await chat.say("House 12, Gandhi Road"))!, /send: a landmark nearby, 6-digit pincode/);
  assert.match((await chat.say("Hanuman mandir"))!, /send: 6-digit pincode/);
  assert.match((await chat.say("999999"))!, /do not deliver to pincode 999999/);
  await chat.say("411021");
  assert.match((await chat.say("no"))!, /What should we change/);
  assert.match((await chat.say("pincode is 411022"))!, /Gandhi Road\. Landmark: Hanuman mandir\. Pincode: 411022/);
  assert.deepEqual(chat.writes, []);
});

test("an address and a time in one message are both saved, each in its place", async () => {
  const address = { action: "address", body: { line1: "Flat 302, Shanti Apartments", landmark: "SBI ATM", pincode: "411021" } };
  for (const message of [
    "Address galat hai. Flat 302, Shanti Apartments, near SBI ATM, 411021, kal shaam bhej dena",
    "Flat 302, Shanti Apartments, near SBI ATM, 411021. Please deliver tomorrow evening",
    "Come tomorrow evening to Flat 302, Shanti Apartments, near SBI ATM, 411021",
  ]) {
    const chat = chatAbout({ reason: "ADDRESS_ISSUE" });
    await chat.say(message);
    await chat.say("yes");
    assert.deepEqual(chat.writes, [address, booking("2026-12-26", "evening")], message);
  }
});

test("the courier was wrong about the address", async () => {
  const chat = chatAbout({ reason: "ADDRESS_ISSUE" });
  assert.match((await chat.say("Address is correct, your courier did not come"))!, /Which day/);
});

test("cash not ready: a yes to online payment needs no second yes", async () => {
  const chat = chatAbout({ reason: "COD_NOT_READY" });
  assert.match(chat.opening, /pay ₹499 online/);
  assert.match((await chat.say("yes"))!, /link to pay ₹499.*Which day/);
  assert.deepEqual(chat.writes, [{ action: "payment-mode", body: { mode: "prepaid" } }]);
  await chat.say("tomorrow evening");
  assert.doesNotMatch((await chat.say("yes"))!, /cash/);
});

test("cash not ready: the customer prefers cash on another day", async () => {
  const chat = chatAbout({ reason: "COD_NOT_READY" });
  await chat.say("no, come tomorrow evening");
  await chat.say("yes");
  assert.deepEqual(chat.writes, [booking("2026-12-26", "evening")]);
});

test("not ordered: one question, then the return", async () => {
  const chat = chatAbout({ reason: "CUSTOMER_REFUSED" });
  assert.match(chat.opening, /Do you still want this order/);
  assert.match((await chat.say("I never ordered this"))!, /send the parcel back to boAt\?/);
  assert.match((await chat.say("I told you, cancel it"))!, /will go back to boAt/); // insisting counts as yes
  assert.deepEqual(chat.writes.map((write) => write.action), ["rto"]);
  assert.equal(chat.memory.outcome, "returned");
});

test("when our day does not suit them we ask for another day, not for a return", async () => {
  const chat = chatAbout();
  assert.match((await chat.say("next week please"))!, /only book up to Monday 28 December/);
  assert.match((await chat.say("no"))!, /Which day/);
});

test("'refused' was a mistake: the customer wants it", async () => {
  const chat = chatAbout({ reason: "CUSTOMER_REFUSED" });
  assert.match((await chat.say("yes I want it"))!, /Which day/);
  assert.match((await chat.say("no"))!, /send the parcel back/);
  assert.match((await chat.say("no"))!, /Which day/); // no return without a yes
  assert.deepEqual(chat.writes, []);
});

test("the agent answers in the customer's language", async () => {
  const chat = chatAbout({}, { language: "en" });
  assert.match((await chat.say("கல் நாளை மாலை வாருங்கள்"))!, /டெலிவரி: டிசம்பர் 26 சனி, மாலை/);
  assert.match((await chat.say("yes"))!, /பதிவு செய்யப்பட்டது/); // an English "yes" does not change it back
});

test("three messages without progress go to the ops desk, but we keep listening", async () => {
  const chat = chatAbout();
  assert.match((await chat.say("hmm"))!, /did not understand.*Which day/);
  await chat.say("asdf");
  assert.match((await chat.say("qwerty"))!, /Our team will look at this/);
  assert.equal(chat.memory.outcome, "handed_over");
  assert.equal(await chat.say("hmm"), undefined); // no nagging while the team has it
  assert.match((await chat.say("tomorrow evening"))!, /Is this right/);
});

test("asking for a person goes to the ops desk at once", async () => {
  const chat = chatAbout();
  assert.match((await chat.say("I want to talk to a manager"))!, /Our team will look at this/);
});

test("STOP: one last message, then silence", async () => {
  const chat = chatAbout({}, { language: "hi" });
  assert.equal(await chat.say("STOP"), "ठीक है, हम आपको दोबारा मैसेज नहीं करेंगे।");
  assert.deepEqual(chat.writes, [{ action: "opt-out", body: {} }]);
  assert.equal(chat.memory.outcome, "opted_out");
  assert.equal(await chat.say("tomorrow evening"), undefined);
  assert.equal(await chat.say("hello?"), undefined);
});

test("STOP before the yes books nothing", async () => {
  const chat = chatAbout();
  await chat.say("tomorrow evening");
  await chat.say("please stop messaging me");
  assert.deepEqual(chat.writes.map((write) => write.action), ["opt-out"]);
});

test("'stop the delivery' is about the parcel, not about our messages", async () => {
  const chat = chatAbout();
  assert.match((await chat.say("stop the delivery"))!, /send the parcel back/);
});

test("an angry customer: no argument, nothing written, then silence", async () => {
  const chat = chatAbout();
  assert.match((await chat.say("You people are useless idiots, stop wasting my time"))!, /sorry for the trouble.*reply HELP/);
  assert.equal(chat.memory.outcome, "closed");
  assert.equal(await chat.say("idiots"), undefined);
  assert.deepEqual(chat.writes, []);
  assert.match((await chat.say("HELP"))!, /Our team will look at this/);
});

test("an angry customer with a request still gets help", async () => {
  const chat = chatAbout();
  assert.match((await chat.say("Useless service! Come tomorrow evening"))!, /Saturday 26 December, evening/);
  await chat.say("yes you idiots");
  assert.deepEqual(chat.writes, [booking("2026-12-26", "evening")]);
});

test("a discount is never promised, and we offer delivery or return", async () => {
  const chat = chatAbout({ reason: "COD_NOT_READY" });
  assert.match((await chat.say("Give me 20% discount and I will accept it"))!, /cannot give discounts or refunds.*Do you still want this order/);
  assert.match((await chat.say("ok fine, bring it"))!, /Which day/);
});

test("a yes that depends on a discount is not a yes", async () => {
  const chat = chatAbout();
  await chat.say("tomorrow evening");
  assert.match((await chat.say("yes if you give a discount"))!, /cannot give discounts.*Is this right/s);
  assert.deepEqual(chat.writes, []);
});

test("when the TMS is down we do not say 'booked'", async () => {
  const chat = chatAbout({}, { result: { status: "pending" } });
  await chat.say("tomorrow evening");
  assert.match((await chat.say("yes"))!, /noted this. Our system is slow/);
});

test("when the TMS says no, a person looks at it", async () => {
  const chat = chatAbout({}, { result: { status: "rejected", code: "BAD_SLOT" } });
  await chat.say("tomorrow evening");
  assert.match((await chat.say("yes"))!, /Our team will look at this/);
  assert.equal(chat.memory.outcome, "handed_over");
});

// ---- What a brand decides

const limited = (changes: Partial<Order["rules"]>, about: Partial<Order> = {}) => ({ ...about, rules: { ...brandRules("boAt"), ...changes } });

test("a return that the brand keeps for a person goes to the desk, and a later yes cannot do it either", async () => {
  const chat = chatAbout(limited({ actions: ["address", "pay_online"] }, { reason: "CUSTOMER_REFUSED" }));
  assert.match((await chat.say("I never ordered this, send it back"))!, /Our team will look at this/);
  assert.equal(chat.memory.outcome, "handed_over");
  await chat.say("yes");
  assert.deepEqual(chat.writes, []);
  await chat.say("okay, bring it tomorrow evening"); // a new day is always allowed
  await chat.say("yes");
  assert.deepEqual(chat.writes, [booking("2026-12-26", "evening")]);

  const saysNo = chatAbout(limited({ actions: [] }, { reason: "CUSTOMER_REFUSED" }));
  await saysNo.say("no"); // to "do you still want this order?"
  assert.equal(saysNo.memory.outcome, "handed_over");
});

test("a forbidden wish halfway a booking is not carried out by the yes that follows", async () => {
  const chat = chatAbout(limited({ actions: [] }));
  assert.match((await chat.say("tomorrow evening"))!, /Is this right/);
  await chat.say("no, send it back");
  await chat.say("yes");
  assert.deepEqual(chat.writes, []);
});

test("online payment is not offered when the brand does not want it", async () => {
  const chat = chatAbout(limited({ actions: ["address", "send_back"] }, { reason: "COD_NOT_READY" }));
  assert.match(chat.opening, /Which day suits you/);
  assert.match((await chat.say("can I pay with UPI?"))!, /Our team will look at this/);
  assert.match((await chat.say("okay, then tomorrow evening"))!, /Saturday 26 December, evening\nIs this right/); // cash after all
  await chat.say("yes");
  assert.deepEqual(chat.writes, [booking("2026-12-26", "evening")]);
});

test("the agent still asks for the address, so the desk has it", async () => {
  const chat = chatAbout(limited({ actions: [] }, { reason: "ADDRESS_ISSUE" }));
  assert.match(chat.opening, /Please send: house number and street/);
  assert.match((await chat.say("Flat 302, Shanti Apartments, near SBI ATM, 411021"))!, /Our team will look at this/);
  assert.deepEqual(chat.writes, []);
});

test("the agent answers in a language the brand allows", async () => {
  const chat = chatAbout(limited({ languages: ["en", "hi"] }), { language: "ta" });
  assert.match(chat.opening, /^Hi Asha/);
  assert.match((await chat.say("நாளை மாலை வாருங்கள்"))!, /Saturday 26 December, evening/); // understood, and answered in English
  assert.match((await chat.say("कल सुबह"))!, /शनिवार/);
});

test("a formal brand sounds different, and says the same", () => {
  for (const language of ["en", "hinglish", "hi", "ta"] as const) {
    const [friendly, formal] = [chatAbout({}, { language }).opening, chatAbout(limited({ tone: "formal" }), { language }).opening];
    assert.notEqual(friendly, formal);
    for (const part of ["Asha", "boAt", "Dellivery", "STOP"]) assert.ok(formal.includes(part), `${language}: ${part}`);
  }
});

test("a brand without its own settings gets the default, whatever its name", () => {
  assert.equal(brandRules("Wakefit").tone, "formal");
  for (const name of ["Unknown", "constructor", ""]) assert.deepEqual(brandRules(name), { tone: "friendly", languages: ["en", "hinglish", "hi", "ta"], actions: ["address", "pay_online", "send_back"] });
});
