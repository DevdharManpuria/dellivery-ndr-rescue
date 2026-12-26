import type { AddressParts } from "../agent/address.ts";
import { answer, type ConversationRow, loadConversation, saveTurn, type Services, toMemory, toolsFor, toOrder } from "../agent/conversation.ts";
import { openDays, openSlots } from "../agent/delivery.ts";
import { type Form, saveForDesk } from "../agent/flow.ts";
import { withLock } from "../lock.ts";
import { addEvent } from "../timeline.ts";
import type { Slot } from "../tms/write-back.ts";
import { findRow, whyBlocked } from "./conversations.ts";
import type { Viewer } from "./session.ts";

// A person from the desk answers instead of the agent.

// What the person did is not allowed or not possible right now. The message is shown to them.
export class Refused extends Error {
  readonly canInsist: boolean; // true: only a warning, they may do it anyway
  constructor(message: string, canInsist = false) {
    super(message);
    this.canInsist = canInsist;
  }
}

// Brands do not allow these promises. The agent cannot make them, and a person gets a warning first.
export const PROMISE = /discount|refund|cash ?back|\bfree\b|\d\s?%|छूट|रिफंड|रिफ़ंड|मुफ़्त|मुफ्त|தள்ளுபடி|இலவச/i;

const MAX_LENGTH = 2_000;

export function takeOver(services: Services, viewer: Viewer, ref: string): Promise<boolean> {
  return change(services, viewer, ref, async ({ id, awb, handler }) => {
    if (handler === viewer.name) return; // a double click
    await services.db.query("update conversations set handled_by = 'human', handler = $2 where id = $1", [id, viewer.name]);
    await addEvent(services.db, awb, { type: "TAKEN_OVER", actor: "human", detail: { by: viewer.name } });
  });
}

export function giveBack(services: Services, viewer: Viewer, ref: string): Promise<boolean> {
  return change(services, viewer, ref, async (row) => {
    mustAnswer(viewer, row);
    await release(services, viewer, row);
    // The customer may have written while the person was here. Then the agent answers that now.
    const { rows: [last] } = await services.db.query<{ sender: string; text: string }>("select sender, text from messages where conversation_id = $1 order by id desc limit 1", [row.id]);
    if (last?.sender === "customer") await answer(services, (await loadConversation(services.db, row.id))!, last.text);
  });
}

export function sendAsDesk(services: Services, viewer: Viewer, ref: string, message: string, clientId: string, isSure: boolean): Promise<boolean> {
  return change(services, viewer, ref, async (row) => {
    mustAnswer(viewer, row);
    if (!isSure && PROMISE.test(message)) throw new Refused("This mentions a discount, a refund or something free. Brands do not allow such promises.", true);
    // The same id twice means the browser tried again, so it is sent once.
    await services.db.query(
      `insert into messages (conversation_id, sender, text, created_at, client_id) values ($1, 'human', $2, $3, $4)
       on conflict (conversation_id, client_id) do nothing`,
      [row.id, message.trim().slice(0, MAX_LENGTH), timeOf(services).toISOString(), clientId],
    );
  });
}

export type Agreement =
  | { kind: "time"; date: string; slot: string }
  | { kind: "address"; line1: string; landmark: string; pincode: string }
  | { kind: "pay_online" }
  | { kind: "send_back" };

// Writes what the person and the customer agreed to the TMS, and confirms it in the customer's language.
export function saveAgreement(services: Services, viewer: Viewer, ref: string, agreement: Agreement): Promise<boolean> {
  return change(services, viewer, ref, async (row) => {
    mustAnswer(viewer, row);
    const now = timeOf(services);
    const tools = await toolsFor(services, row, "human");
    const before = toMemory(row);
    const form = await toForm(agreement, row, tools.isServiceable, now);
    const turn = await saveForDesk(toOrder(row), before, form, tools, now);
    if (turn.reason) throw new Refused("The TMS did not accept this. The timeline shows the reason.");
    await saveTurn(services.db, row, before, turn, now, "human");
    // Booked or sent back: the work is done, so the agent looks after the chat again.
    if (agreement.kind === "time" || agreement.kind === "send_back") await release(services, viewer, row);
  });
}

async function toForm(agreement: Agreement, row: ConversationRow, isServiceable: (pincode: string) => Promise<boolean>, now: Date): Promise<Form> {
  switch (agreement.kind) {
    case "time": {
      const { date, slot } = agreement;
      if (!openDays(now).includes(date) || !openSlots(date, now).includes(slot as Slot)) throw new Refused("This time is not possible. Choose another one.");
      return { date, slot: slot as Slot };
    }
    case "address": {
      const [line1 = "", landmark = "", pincode = ""] = [agreement.line1, agreement.landmark, agreement.pincode].map((part) => String(part ?? "").trim().slice(0, 200));
      if (!line1 || !landmark || !pincode) throw new Refused("Fill in the street, a landmark and the pincode.");
      if (!/^[1-9]\d{5}$/.test(pincode)) throw new Refused("A pincode has 6 digits.");
      if (!(await isServiceable(pincode))) throw new Refused(`We do not deliver to pincode ${pincode}.`);
      return { address: { line1, landmark, pincode } satisfies AddressParts };
    }
    case "pay_online":
      if (row.payment_mode !== "COD" || row.data.saved.payOnline) throw new Refused("This order is already set to online payment.");
      return { payOnline: true };
    case "send_back":
      return { sendBack: true };
  }
}

// Runs one step while holding the lock that incoming messages use too. So a STOP that arrives in the
// same second comes either before this step, and blocks it, or after it. Gives false if there is no such chat.
async function change({ db }: Services, viewer: Viewer, ref: string, step: (row: ConversationRow) => Promise<void>): Promise<boolean> {
  const found = await findRow(db, ref);
  if (!found) return false;
  return withLock(`conversation:${found.id}`, async () => {
    const blocked = whyBlocked(viewer, (await findRow(db, ref))!);
    if (blocked) throw new Refused(blocked);
    await step((await loadConversation(db, found.id))!);
    return true;
  });
}

function mustAnswer(viewer: Viewer, { handler }: ConversationRow): void {
  if (handler !== viewer.name) throw new Refused(handler ? "Someone else is answering this chat now." : "Take over this chat first.");
}

async function release({ db }: Services, viewer: Viewer, { id, awb }: ConversationRow): Promise<void> {
  // "Needs a person" is over, and the agent starts with fresh patience.
  await db.query(
    `update conversations set handled_by = 'agent', handler = null, data = jsonb_set(data, '{stuck}', '0'),
       outcome = case when outcome = 'handed_over' then null else outcome end where id = $1`,
    [id],
  );
  await addEvent(db, awb, { type: "GIVEN_BACK", actor: "human", detail: { by: viewer.name } });
}

const timeOf = ({ now = () => new Date() }: Services) => now();
