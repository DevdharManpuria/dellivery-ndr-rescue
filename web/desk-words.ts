import type { DeskConversation, DeskRow, Status, View } from "../src/desk/conversations.ts";
import { longDay } from "./shared.ts";

// Everything the console says about a conversation. The server sends codes, this file turns them into words.
type Codes = Record<string, string>;

export const STATUS: Record<Status, string> = {
  needs_person: "Needs a person",
  working: "Agent is on it",
  rescued: "Rescued",
  returned: "Goes back to the brand",
  opted_out: "Said STOP",
  closed: "Ended politely",
};

export const HANDOVER: Codes = {
  asked_for_a_person: "Asked for a person",
  not_understood: "The agent did not understand",
  tms_problem: "Problem with the TMS",
  no_reply: "No reply after the reminder",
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
  working: "The agent has no open conversations.",
  rescued: "No rescued orders yet.",
  not_rescued: "No lost orders.",
  all: "No conversations yet.",
};

const WRITES: Codes = { reattempt: "New delivery", address: "New address", "payment-mode": "Online payment", rto: "Return to the brand", "opt-out": "STOP" };

export const statusOf = ({ status, handover }: Pick<DeskRow, "status" | "handover">) => (handover && HANDOVER[handover]) || STATUS[status];

const dayAndSlot = ({ date, slot }: Record<string, unknown>) => `${longDay(`${date}T12:00:00+05:30`)}, ${slot}`;

export const waitingFor = ({ action, body }: DeskConversation["waiting"][number]) =>
  action === "reattempt" ? `${WRITES[action]}: ${dayAndSlot(body)}` : (WRITES[action] ?? action);

// One line on the timeline: what happened, and the detail that matters.
export function describeEvent({ type, detail }: Pick<DeskConversation["events"][number], "type" | "detail">): [what: string, detail: string] {
  const { reason, language, pincode, action, code } = detail as Codes;
  switch (type) {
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
