import type { DeskConversation, DeskRow, Source, Status, View } from "../src/desk/conversations.ts";
import type { Action, BrandRules } from "../src/brands.ts";
import { longDay } from "./shared.ts";

// Everything the console says about a conversation. The server sends codes, this file turns them into words.
type Codes = Record<string, string>;

export const STATUS: Record<Status, string> = {
  needs_person: "Needs a person",
  with_desk: "With the desk",
  working: "Agent is on it",
  rescued: "Rescued",
  returned: "Goes back to the brand",
  opted_out: "Said STOP",
  closed: "Ended politely",
};

// The same groups on the numbers page, in the order a rescue goes well, needs work, or is over.
export const RESULT: Record<Status, string> = {
  rescued: "Rescued",
  working: "Agent is on it",
  needs_person: "Needs a person",
  with_desk: "With the desk",
  returned: "Goes back to the brand",
  opted_out: "Said STOP",
  closed: "Ended politely",
};

export const HANDOVER: Codes = {
  asked_for_a_person: "Asked for a person",
  not_understood: "The agent did not understand",
  tms_problem: "Problem with the TMS",
  no_reply: "No reply after the reminder",
  brand_rule: "The brand wants a person for this",
};

export const REASON: Codes = {
  CUSTOMER_NOT_REACHABLE: "Nobody answered",
  ADDRESS_ISSUE: "Address not found",
  COD_NOT_READY: "Cash was not ready",
  FUTURE_DELIVERY_REQUESTED: "Asked for another day",
  CUSTOMER_REFUSED: "Parcel refused",
};

export const LANGUAGE: Codes = { en: "English", hinglish: "Hinglish", hi: "Hindi", ta: "Tamil" };

export const SOURCE: Codes = { customer: "", practice: "Practice order", test: "Automated test" };

export const NOBODY: Record<View, string> = {
  needs_person: "Nobody is waiting for a person.",
  with_desk: "Nobody at the desk has a chat open.",
  working: "The agent has no open conversations.",
  rescued: "No rescued orders yet.",
  not_rescued: "No lost orders.",
  all: "No conversations yet.",
};

// What saving an agreement does, so nobody is surprised.
export const EFFECT: Codes = {
  time: "The customer gets a confirmation. Then the agent looks after the chat again.",
  address: "The customer gets a confirmation and is asked for a day. The courier only comes back when a day is booked.",
  pay_online: "The TMS sends the customer a payment link. A day still has to be booked.",
  send_back: "The parcel goes back to the brand, and the customer gets a confirmation. Only do this when the customer is sure.",
};

const BY_A_PERSON: Record<Action, string> = { address: "new addresses", pay_online: "online payment", send_back: "returns" };

// What a brand decided, in one line.
export function rulesText({ tone, languages, actions }: BrandRules): string {
  const forPerson = (Object.keys(BY_A_PERSON) as Action[]).filter((action) => !actions.includes(action)).map((action) => BY_A_PERSON[action]);
  const limits = [
    ...(languages.length < Object.keys(LANGUAGE).length ? [`only in ${languages.map((language) => LANGUAGE[language]).join(", ")}`] : []),
    ...(forPerson.length ? [`a person handles ${forPerson.join(", ")}`] : []),
  ];
  return [tone === "formal" ? "Formal" : "Friendly", ...(limits.length ? limits : ["no limits"])].join(", ");
}

export const percent = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

export const rupees = (amount: number, digits = 2) => `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export function duration(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
}

// Says what is being counted, so nobody takes our own tests for customers.
export function countedText({ customer, practice, test }: Record<Source, number>): string {
  const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [...count(customer, "customer", "customers"), ...count(practice, "practice order", "practice orders"), ...count(test, "automated test", "automated tests")];
  return parts.length ? `Counted here: ${parts.join(", ")}.` : "Nothing to count yet.";
}

export const sentenceDay = (date: string) => longDay(`${date}T12:00:00+05:30`);

const WRITES: Codes = { reattempt: "New delivery", address: "New address", "payment-mode": "Online payment", rto: "Return to the brand", "opt-out": "STOP" };

export function statusOf({ status, handover, handler, is_mine: isMine, is_waiting: isWaiting }: Pick<DeskRow, "status" | "handover" | "handler" | "is_mine" | "is_waiting">): string {
  if (status === "with_desk" && isMine) return isWaiting ? "Waiting for you" : "You are answering";
  if (status === "with_desk" && handler) return isWaiting ? `Waiting for ${inSentence(handler)}` : `${handler} is answering`;
  return (handover && HANDOVER[handover]) || STATUS[status];
}

export const inSentence = (handler: string) => (handler === "The desk" ? "the desk" : handler);

const dayAndSlot = ({ date, slot }: Record<string, unknown>) => `${sentenceDay(String(date))}, ${slot}`;

export const waitingFor = ({ action, body }: DeskConversation["waiting"][number]) =>
  action === "reattempt" ? `${WRITES[action]}: ${dayAndSlot(body)}` : (WRITES[action] ?? action);

// One line on the timeline: what happened, and the detail that matters.
export function describeEvent({ type, detail, actor }: Pick<DeskConversation["events"][number], "type" | "detail"> & { actor?: string }): [what: string, detail: string] {
  const { reason, language, pincode, action, code, by } = detail as Codes;
  if (actor === "human" && !by) {
    const [what, more] = describeEvent({ type, detail });
    return [`${what} by the desk`, more];
  }
  switch (type) {
    case "TAKEN_OVER": return [`${by} took over the chat`, "The agent is silent"];
    case "GIVEN_BACK": return [`${by} gave the chat back`, "The agent answers again"];
    case "DELIVERY_FAILED": return ["Delivery failed", REASON[reason!] ?? reason ?? ""];
    case "CUSTOMER_CONTACTED": return ["Agent wrote to the customer", `In ${LANGUAGE[language!] ?? language}`];
    case "REMINDER_SENT": return ["Agent sent the one reminder", ""];
    case "HANDED_TO_OPS": return ["Handed to the desk", HANDOVER[reason!] ?? ""];
    case "CLOSED_POLITELY": return ["Agent ended the chat politely", "Angry message without a request"];
    case "REATTEMPT_SCHEDULED": return ["New delivery booked", dayAndSlot(detail)];
    case "ADDRESS_UPDATED": return ["Address changed", `Pincode ${pincode}`];
    case "PAYMENT_LINK_SENT": return ["Changed to online payment", "The TMS sends the payment link"];
    case "RTO_CONFIRMED": return ["Return to the brand confirmed", ""];
    case "CUSTOMER_OPTED_OUT": return ["Customer said STOP", "No more messages"];
    case "TMS_REJECTED": return [`The TMS refused: ${WRITES[action!] ?? action}`, code ?? ""];
    default: return [type, ""];
  }
}
