import type { Action, BrandRules } from "../brands.ts";
import type { Slot, Write, WriteResult } from "../tms/write-back.ts";
import type { AddressParts } from "./address.ts";
import { checkDay, openDays, openSlots } from "./delivery.ts";
import type { Language } from "./language.ts";
import { choices, dayName, type Replies, replies, rupees, wordsFor } from "./replies/index.ts";
import type { Signal, Understanding } from "./rules.ts";

export interface Order {
  reason: string;
  name: string;
  brand: string;
  rules: BrandRules;
  items: string;
  amount: number;
  isCod: boolean;
}

// What the customer wants. Nothing in the form is saved in the TMS until they say yes.
export interface Form {
  date?: string;
  slot?: Slot;
  address?: AddressParts; // an empty address means we need one
  payOnline?: true;
  sendBack?: true;
}

export type Outcome = "rescheduled" | "returned" | "handed_over" | "opted_out" | "closed";

// Everything we remember between two messages.
export interface Memory {
  language: Language;
  heardLanguage: boolean; // false while we only know the language from the customer's profile
  asked: "when" | "address" | "want" | "pay_online" | "confirm" | "change" | "nothing"; // our last question
  form: Form;
  saved: { time?: { date: string; slot: Slot }; payOnline?: true; sentBack?: true }; // already in the TMS
  stuck: number; // messages in a row that did not get us any further
  outcome?: Outcome;
}

export interface Tools {
  isServiceable(pincode: string): Promise<boolean>;
  write(write: Write): Promise<WriteResult>;
}

export interface Turn {
  memory: Memory;
  reply?: string;
  reason?: "asked_for_a_person" | "not_understood" | "tms_problem" | "brand_rule"; // why it went to the ops desk
}

interface Chat {
  order: Order;
  memory: Memory;
  say: Replies;
  notes: string[]; // short remarks that go before the next question
  now: Date;
}

const MAX_STUCK = 3;
const REQUESTS: Signal[] = ["yes", "no", "wants_order", "refuses_order", "wrong_address", "address_is_right", "wants_prepaid"];

export function openConversation(order: Order, profileLanguage: Language, now: Date): Turn {
  const language = allowedLanguage(order, profileLanguage);
  const say = wordsFor(language, order.rules);
  const reason = (order.reason in say.why ? order.reason : "OTHER") as keyof Replies["why"];
  const memory: Memory = { language, heardLanguage: false, asked: "when", form: {}, saved: {}, stuck: 0 };
  if (reason === "ADDRESS_ISSUE") memory.form.address = {};
  if (reason === "COD_NOT_READY" && order.isCod && order.rules.actions.includes("pay_online")) memory.asked = "pay_online";
  if (reason === "CUSTOMER_REFUSED") memory.asked = "want";

  const chat: Chat = { order, memory, say, notes: [], now };
  const question = sameQuestion(chat);
  return { memory: { ...memory, asked: question.asked }, reply: [say.hello(order.name, order.brand), say.why[reason], question.text, say.stopHint].join(" ") };
}

// The customer went silent, so we repeat our last question once.
export function remind(order: Order, before: Memory, now: Date): Turn {
  const memory = structuredClone(before);
  const say = wordsFor(memory.language, order.rules);
  const chat: Chat = { order, memory, say, notes: [say.reminder(order.brand)], now };
  checkTime(chat, undefined); // the slot we asked about may be over by now
  const question = sameQuestion(chat);
  memory.asked = question.asked;
  return { memory, reply: [...chat.notes, question.text].join(" ") };
}

// Buttons under our last question, so the customer can tap instead of type.
export function quickReplies({ asked, form, language, outcome }: Memory, now: Date): string[] {
  const say = replies[language];
  if (outcome === "handed_over" || outcome === "opted_out" || outcome === "closed") return [];
  if (asked === "confirm" || asked === "want" || asked === "pay_online") return [say.yes, say.no];
  if (asked !== "when") return [];
  if (form.date) return openSlots(form.date, now).map((slot) => say.slots[slot]);
  return openDays(now).map((date) => dayName(date, language));
}

// Tells the AI what we asked, without any personal data.
export function questionInWords({ asked, form }: Memory): string {
  if (asked === "confirm") return form.sendBack ? "should we cancel the order and return the parcel?" : "is the delivery plan we described right?";
  return {
    when: "which day and time should we deliver?",
    address: "what is your address?",
    want: "do you still want this order?",
    pay_online: "would you like to pay online instead of cash?",
    change: "what should we change?",
    nothing: "nothing, everything is arranged",
  }[asked];
}

// One customer message in, one reply out: fill in the form, then do or ask the next thing.
export async function takeTurn(
  order: Order, before: Memory, message: string, reading: Understanding, tools: Tools, now: Date,
): Promise<Turn> {
  const memory = structuredClone(before);
  const language = chooseLanguage(memory, reading);
  if (language) Object.assign(memory, { language: allowedLanguage(order, language), heardLanguage: true });
  const chat: Chat = { order, memory, say: wordsFor(memory.language, order.rules), notes: [], now };
  const said = (...signals: Signal[]) => signals.some((signal) => reading.signals.includes(signal));

  if (memory.outcome === "opted_out") return { memory }; // never message them again, whatever they write
  if (said("stop")) return optOut(chat, tools);
  // "Tomorrow evening, call me before you come" is a booking, not a call for a person.
  if (said("asks_human") && !reading.day && !reading.slot && !reading.address) return handOver(chat, "asked_for_a_person");
  // "Useless service! Come tomorrow evening" is still a request, so only pure anger ends the chat.
  const isRequest = reading.day || reading.slot || reading.address || said(...REQUESTS);
  if (said("abuse") && !isRequest) return closePolitely(chat);

  // "Pay online?" - "Yes" already is the confirmation, so we do not ask twice.
  if (memory.asked === "pay_online" && said("yes") && !reading.unsure) {
    memory.form.payOnline = true;
    memory.asked = "confirm";
  }

  const formBefore = JSON.stringify(memory.form);
  const problem = await fillForm(chat, message, reading, tools);
  const isSame = () => JSON.stringify(memory.form) === formBefore;

  if (isSame() && said("no")) turnDown(chat);
  if (wantsForbidden(order, memory.form)) {
    // Forget the wish, so that a later "yes" can never carry it out after all. The desk reads it in the chat.
    Object.assign(memory, { form: {}, asked: memory.saved.time || memory.saved.sentBack ? "nothing" : "when" });
    return handOver(chat, "brand_rule");
  }
  if (isSame() && !problem && confirms(memory, message, reading)) return carryOut(chat, tools);
  if (said("asks_discount")) {
    chat.notes.push(chat.say.noDiscount);
    if (isSame() && ["when", "pay_online"].includes(memory.asked)) memory.asked = "want"; // bring it, or send it back?
  }

  if (said("asks_order_details")) chat.notes.push(chat.say.orderDetails(order.brand, order.items, rupees(order.amount)));
  if (said("off_topic") && isSame()) chat.notes.push(chat.say.onlyDelivery);
  if (reading.unsure && isSame() && chat.notes.length === 0) chat.notes.push(chat.say.sorry);

  const question = !isSame() || said("yes", "wants_order") ? nextQuestion(chat) : sameQuestion(chat);
  const isStuck = isSame() && question.asked === before.asked && question.asked !== "nothing";
  memory.asked = question.asked;
  memory.stuck = isStuck ? memory.stuck + 1 : 0;
  if (isStuck && memory.outcome === "handed_over") return { memory }; // our team already has it
  if (memory.stuck >= MAX_STUCK) return handOver(chat, "not_understood");
  return { memory, reply: [...chat.notes, question.text].join(" ") };
}

const allowedLanguage = ({ rules }: Order, language: Language): Language => (rules.languages.includes(language) ? language : rules.languages[0]!);

// Something that the brand wants a person to handle.
function wantsForbidden({ rules }: Order, { address, payOnline, sendBack }: Form): boolean {
  const wishes: Action[] = [];
  if (address && Object.keys(address).length > 0) wishes.push("address"); // empty: we only asked for it
  if (payOnline) wishes.push("pay_online");
  if (sendBack) wishes.push("send_back");
  return wishes.some((wish) => !rules.actions.includes(wish));
}

// The customer's own words decide the language. An English "yes" or address proves little, because
// people type those in English whatever language they speak.
function chooseLanguage(memory: Memory, { language, signals, day, slot, address }: Understanding): Language | undefined {
  const onlyYesNo = !day && !slot && signals.every((signal) => signal === "yes" || signal === "no");
  if (language === "en" && onlyYesNo && (signals.length > 0 || (address && memory.heardLanguage))) return undefined;
  return language;
}

// Puts what the customer said into the form. Gives true if something they asked for is not possible.
async function fillForm(chat: Chat, message: string, reading: Understanding, tools: Tools): Promise<boolean> {
  const { memory, say, notes, order } = chat;
  const { form, saved } = memory;
  const said = (signal: Signal) => reading.signals.includes(signal);
  const { day, slot } = reading;

  const parts = reading.address ?? (memory.asked === "address" ? guessAddressPart(message, form.address, reading) : undefined);
  // A return is the hardest to undo, so any other wish in the same message goes first.
  if (said("refuses_order") && !day && !slot && !said("wants_prepaid")) form.sendBack = true;
  else if (day || slot || parts || said("wants_order") || said("wants_prepaid") || said("wrong_address")) delete form.sendBack;

  if (said("wants_prepaid")) {
    if (order.isCod && !saved.payOnline) form.payOnline = true;
    else notes.push(say.alreadyPrepaid);
  }
  // We offered online payment, and they said "no, come tomorrow evening": they will pay cash.
  if (memory.asked === "confirm" && said("no") && !form.date) delete form.payOnline;

  // "Make it morning" after booking: keep the day we already have.
  if (saved.time && (day || slot)) Object.assign(form, { ...saved.time, ...form });
  if (slot) form.slot = slot;
  const timeProblem = checkTime(chat, day);

  if (parts) form.address = mergeAddress(form.address, parts);
  else if (said("wrong_address")) form.address ??= {};
  else if (said("address_is_right") && memory.asked === "address") delete form.address;
  return (await checkPincode(chat, tools)) || timeProblem;
}

// Also runs when no new day was given: "today evening" may be over by the time they say yes.
function checkTime({ memory: { form, language }, say, notes, now }: Chat, day: Understanding["day"]): boolean {
  const wanted = day ?? form.date;
  const check = wanted === undefined ? undefined : checkDay(wanted, now);
  if (check) form.date = check.instead ?? check.date;
  if (check?.problem) {
    const lastDay = dayName(openDays(now).at(-1)!, language);
    notes.push({ sunday: say.sunday, too_far: say.tooFar(lastDay), past: say.past, today_is_over: say.todayIsOver }[check.problem]);
  }
  if (form.date && form.slot && !openSlots(form.date, now).includes(form.slot)) {
    notes.push(say.slotIsOver(say.slots[form.slot]));
    delete form.slot;
    return true;
  }
  return check?.problem !== undefined;
}

async function checkPincode({ memory: { form }, say, notes }: Chat, tools: Tools): Promise<boolean> {
  const pincode = form.address?.pincode;
  if (!pincode) return false;
  const isComplete = /^[1-9]\d{5}$/.test(pincode);
  if (isComplete && (await tools.isServiceable(pincode))) return false;
  notes.push(isComplete ? say.notServed(pincode) : say.badPincode(pincode));
  delete form.address!.pincode; // keep the rest, so we only ask for the pincode again
  return true;
}

// We asked for the missing part, so "Hanuman mandir" is the landmark even without the word "near".
function guessAddressPart(message: string, address: AddressParts = {}, reading: Understanding): AddressParts | undefined {
  const text = message.trim();
  const isOther = reading.signals.some((signal) => signal !== "off_topic") || reading.day || reading.slot || text.includes("?");
  if (isOther || !text) return undefined;
  if (!hasHouseNumber(address)) return /\d/.test(text) ? { line1: text } : undefined;
  return address.landmark ? undefined : { landmark: text };
}

function mergeAddress(old: AddressParts = {}, added: AddressParts): AddressParts {
  const merged = { ...old, ...added };
  // First "Shanti Niwas, Canal Road", then "House 12": the second completes the first.
  if (old.line1 && added.line1 && !hasHouseNumber(old) && !added.line1.includes(old.line1)) {
    merged.line1 = `${added.line1}, ${old.line1}`;
  }
  return merged;
}

const hasHouseNumber = (address: AddressParts) => /\d/.test(address.line1 ?? "");

function confirms({ asked, form }: Memory, message: string, reading: Understanding): boolean {
  const said = (signal: Signal) => reading.signals.includes(signal);
  if (asked !== "confirm" || reading.unsure || said("no") || said("asks_discount")) return false; // "yes, if you give 10% off"
  if (said("yes") || (form.address && said("address_is_right"))) return true;
  // Saying the same thing again is also a yes: "I said cancel it!"
  if (form.sendBack) return said("refuses_order");
  return !!reading.day && !!reading.slot && !message.includes("?");
}

// The customer said no to our last question.
function turnDown({ memory }: Chat): void {
  const { form, asked } = memory;
  if (asked === "when" && form.date) delete form.date; // that day does not work, so ask for another one
  else if (asked === "when" || asked === "want") form.sendBack = true; // we still ask before returning it
  else if (asked === "pay_online") memory.asked = "when"; // cash, so we need a day
  else if (asked !== "confirm") return;
  else if (form.sendBack) delete form.sendBack;
  else if (form.address || (form.payOnline && form.date)) memory.asked = "change"; // keep it all, fix one thing
  else memory.form = {};
}

interface Question {
  asked: Memory["asked"];
  text: string;
}

// Looks at the form and asks for whatever is missing. When nothing is missing, asks for a yes.
function nextQuestion(chat: Chat): Question {
  const { order, say, now, memory: { form, saved, language } } = chat;
  if (form.sendBack) return { asked: "confirm", text: say.askReturn(order.brand) };

  if (form.address) {
    const missing: string[] = [];
    if (!hasHouseNumber(form.address)) missing.push(say.addressParts.line1);
    if (!form.address.landmark) missing.push(say.addressParts.landmark);
    if (!form.address.pincode) missing.push(say.addressParts.pincode);
    if (missing.length) return { asked: "address", text: say.askAddress(missing.join(", ")) };
  }

  const days = choices(openDays(now).map((date) => dayName(date, language)), say.or);
  if (form.date && !form.slot) {
    const slots = openSlots(form.date, now);
    if (slots.length > 1) return { asked: "when", text: say.askSlot(dayName(form.date, language), choices(slots.map((slot) => say.slots[slot]), say.or)) };
    form.slot = slots[0]!; // only one is left, and we still ask for a yes
  }
  if (form.slot && !form.date) return { asked: "when", text: say.askDay(say.slots[form.slot], days) };

  const details = describe(chat);
  if (details.length) return { asked: "confirm", text: say.confirm(details.join("\n")) };
  if (saved.time) return { asked: "nothing", text: say.booked(dayName(saved.time.date, language), say.slots[saved.time.slot]) };
  if (saved.sentBack) return { asked: "nothing", text: say.returned(order.brand) };
  return { asked: "when", text: say.askWhen(days) };
}

// Asks again without assuming anything new.
function sameQuestion(chat: Chat): Question {
  const { order, say, memory: { asked } } = chat;
  if (asked === "want") return { asked, text: say.askWant };
  if (asked === "pay_online") return { asked, text: say.askPayOnline(rupees(order.amount)) };
  if (asked === "change") return { asked, text: say.askChange };
  return nextQuestion(chat);
}

function describe({ order, say, memory: { form, language } }: Chat): string[] {
  const { address, payOnline, date, slot } = form;
  const lines: string[] = [];
  if (address) lines.push(say.detailAddress(address.line1!, address.landmark!, [address.pincode, address.city].filter(Boolean).join(" ")));
  if (payOnline) lines.push(say.detailPrepaid(rupees(order.amount)));
  if (date && slot) lines.push(say.detailTime(dayName(date, language), say.slots[slot]));
  return lines;
}

function toWrites({ sendBack, address, payOnline, date, slot }: Form): Write[] {
  if (sendBack) return [{ action: "rto", body: { reason: "Customer asked for a return" } }];
  const writes: Write[] = [];
  if (address) writes.push({ action: "address", body: { line1: address.line1!, landmark: address.landmark!, pincode: address.pincode!, ...(address.city && { city: address.city }) } });
  if (payOnline) writes.push({ action: "payment-mode", body: { mode: "prepaid" } });
  if (date && slot) writes.push({ action: "reattempt", body: { date, slot } });
  return writes;
}

// The customer said yes. Apart from STOP, this is the only place where the agent changes something in the TMS.
async function carryOut(chat: Chat, tools: Tools): Promise<Turn> {
  const { order, memory, say, notes } = chat;
  const { saved, language } = memory;
  let isSlow = false;
  for (const write of toWrites(memory.form)) {
    const { status } = await tools.write(write);
    if (status === "rejected") return handOver(chat, "tms_problem"); // our own checks passed, so a person should look
    if (status === "pending") isSlow = true;

    if (write.action === "address") notes.push(say.addressSaved);
    if (write.action === "payment-mode") {
      saved.payOnline = true;
      notes.push(say.prepaidSaved(rupees(order.amount)));
    }
    if (write.action === "reattempt") {
      saved.time = write.body;
      delete saved.sentBack;
      memory.outcome = "rescheduled";
      notes.push(say.booked(dayName(write.body.date, language), say.slots[write.body.slot]));
      if (order.isCod && !saved.payOnline) notes.push(say.keepCash(rupees(order.amount)));
    }
    if (write.action === "rto") {
      saved.sentBack = true;
      delete saved.time;
      memory.outcome = "returned";
      notes.push(say.returned(order.brand));
    }
  }
  if (isSlow) notes.splice(0, notes.length, say.slowSystem); // do not say "booked" before it is

  memory.form = {};
  memory.stuck = 0;
  memory.asked = "nothing";
  // A new address or payment alone does not bring the courier back: we still need a day.
  if (!saved.time && !saved.sentBack) {
    const question = nextQuestion(chat);
    memory.asked = question.asked;
    notes.push(question.text);
  }
  return { memory, reply: notes.join(" ") };
}

// A person at the desk agreed on something with the customer. Same writes and same sentences as the agent.
export function saveForDesk(order: Order, before: Memory, form: Form, tools: Tools, now: Date): Promise<Turn> {
  const memory = { ...structuredClone(before), form };
  return carryOut({ order, memory, say: wordsFor(memory.language, order.rules), notes: [], now }, tools);
}

// No arguing and nothing written to the TMS. If they are still angry after this, we stay silent.
function closePolitely({ memory, say }: Chat): Turn {
  if (memory.outcome === "closed") return { memory };
  // A delivery that is already booked stays booked.
  const outcome = memory.saved.time || memory.saved.sentBack ? memory.outcome : "closed";
  return { memory: { ...memory, form: {}, asked: "nothing", outcome }, reply: say.closed };
}

// Legal rule: one last message, then silence. It holds even if the TMS is down or says no.
async function optOut({ memory, say }: Chat, tools: Tools): Promise<Turn> {
  await tools.write({ action: "opt-out", body: {} });
  return { memory: { ...memory, form: {}, asked: "nothing", outcome: "opted_out" }, reply: say.optedOut };
}

// We keep listening after this. If the customer then says something clear, the agent still helps.
function handOver({ memory, say }: Chat, reason: Turn["reason"]): Turn {
  return { memory: { ...memory, stuck: 0, outcome: "handed_over" }, reply: say.handover, reason };
}
