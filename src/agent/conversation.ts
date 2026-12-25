import type { Db } from "../db.ts";
import { withLock } from "../lock.ts";
import { logError } from "../pii.ts";
import { addEvent } from "../timeline.ts";
import type { TmsClient } from "../tms/client.ts";
import { type Write, writeBack } from "../tms/write-back.ts";
import type { AiReader } from "./ai.ts";
import { readWithRules } from "./rules.ts";
import { type Memory, openConversation, type Order, type Outcome, takeTurn, type Turn } from "./flow.ts";
import type { Language } from "./language.ts";
import { replies } from "./replies/index.ts";
import { type Reading, understand } from "./understand.ts";

export interface Services {
  db: Db;
  tms: TmsClient;
  ai: AiReader;
  now?: () => Date; // tests can choose the time
}

interface NdrRow {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  payment_mode: string;
  cod_amount: number;
  customer_name: string;
  customer_phone: string;
  preferred_language: string | null;
  address: { line1: string };
  items: { name: string; qty: number }[];
}

interface ConversationRow extends NdrRow {
  id: string;
  language: Language;
  state: Memory["asked"];
  data: Pick<Memory, "heardLanguage" | "form" | "saved" | "stuck">;
  outcome: Outcome | null;
  handled_by: "agent" | "human";
}

export interface Started {
  id: string;
  messages: string[]; // empty if this conversation already existed
}

// Sends the first message for a failed delivery. Calling it twice does not message the customer twice.
export function startConversation({ db, now = () => new Date() }: Services, ndrId: string): Promise<Started> {
  return withLock(`start:${ndrId}`, async () => {
    const { rows: [existing] } = await db.query<{ id: string }>("select id from conversations where ndr_id = $1", [ndrId]);
    if (existing) return { id: existing.id, messages: [] };

    const { rows: [ndr] } = await db.query<NdrRow>("select * from ndrs where ndr_id = $1", [ndrId]);
    if (!ndr) throw new Error(`Unknown NDR ${ndrId}`);
    const { memory, reply } = openConversation(toOrder(ndr), profileLanguage(ndr.preferred_language), now());
    const { language, asked, ...data } = memory;
    // One statement, so we never have a conversation without its first message.
    const { rows: [added] } = await db.query<{ id: string }>(
      `with started as (
         insert into conversations (ndr_id, language, state, data) values ($1, $2, $3, $4) returning id
       ), logged as (
         insert into events (awb, type, actor, detail) values ($6, 'CUSTOMER_CONTACTED', 'agent', jsonb_build_object('language', $2::text))
       ), sent as (
         insert into messages (conversation_id, sender, text) select id, 'agent', $5 from started
       )
       select id from started`,
      [ndrId, language, asked, JSON.stringify(data), reply, ndr.awb],
    );
    return { id: added!.id, messages: [reply!] };
  });
}

// Handles one customer message and gives our replies. Two messages sent quickly are handled in order.
// Gives undefined if there is no such conversation.
export function receiveMessage(services: Services, id: string, text: string): Promise<string[] | undefined> {
  return withLock(`conversation:${id}`, async () => {
    const { db } = services;
    const { rows: [row] } = await db.query<ConversationRow>(
      "select n.*, c.* from conversations c join ndrs n using (ndr_id) where c.id = $1",
      [id],
    );
    if (!row) return undefined;
    await db.query("insert into messages (conversation_id, sender, text) values ($1, 'customer', $2)", [id, text]);
    // A person is answering, so the agent stays quiet. Except for STOP, which must always work.
    if (row.handled_by === "human" && !readWithRules(text).signals.includes("stop")) return [];

    const before: Memory = { ...row.data, language: row.language, asked: row.state, outcome: row.outcome ?? undefined };
    const turn = await think(services, row, before, text);
    await saveTurn(db, row, before, turn);
    return turn.reply ? [turn.reply] : [];
  });
}

async function think({ db, tms, ai, now = () => new Date() }: Services, row: ConversationRow, before: Memory, text: string): Promise<Turn> {
  const tools = {
    isServiceable: (pincode: string) => tms.isServiceable(pincode),
    write: async (write: Write) => {
      if (write.action === "opt-out") await rememberOptOut(db, row); // ours first, in case the TMS is down
      return writeBack(db, tms, row.awb, write);
    },
  };
  try {
    const reading = await understand(text, {
      customer: { name: row.customer_name, addressLine: row.address.line1 },
      question: questionInWords(before),
      expectsAddress: before.form.address !== undefined,
    }, ai);
    await recordAiCall(db, row.id, reading.ai);
    return await takeTurn(toOrder(row), before, text, reading, tools, now());
  } catch (error) {
    // The TMS is down or we have a bug. The customer still gets an answer, and a person takes a look.
    logError(`Conversation ${row.id} needs a person`, error);
    return { memory: { ...before, outcome: "handed_over" }, reply: replies[before.language].handover };
  }
}

async function saveTurn(db: Db, row: ConversationRow, before: Memory, { memory, reply }: Turn): Promise<void> {
  const { language, asked, outcome, ...data } = memory;
  const isDone = outcome === "rescheduled" || outcome === "returned";
  await db.query(
    `with updated as (
       update conversations set language = $2, state = $3, data = $4, outcome = $5,
         resolved_at = case when $6 then coalesce(resolved_at, now()) end
       where id = $1
     )
     insert into messages (conversation_id, sender, text) select $1, 'agent', $7 where $7::text is not null`,
    [row.id, language, asked, JSON.stringify(data), outcome ?? null, isDone, reply ?? null],
  );
  const event = { handed_over: "HANDED_TO_OPS", closed: "CLOSED_POLITELY" }[outcome as string];
  if (event && outcome !== before.outcome) await addEvent(db, row.awb, { type: event, actor: "agent" });
}

// The TMS records an opt-out for one shipment. We keep the phone number, to skip their other orders too.
async function rememberOptOut(db: Db, { customer_phone, awb }: ConversationRow): Promise<void> {
  await db.query("insert into opt_outs (phone, awb) values ($1, $2) on conflict (phone) do nothing", [customer_phone, awb]);
}

async function recordAiCall(db: Db, id: string, usage: Reading["ai"]): Promise<void> {
  if (!usage) return;
  await db.query(
    "insert into ai_calls (conversation_id, model, input_tokens, output_tokens) values ($1, $2, $3, $4)",
    [id, usage.model, usage.inputTokens, usage.outputTokens],
  );
}

function toOrder(ndr: NdrRow): Order {
  return {
    reason: ndr.reason_code,
    name: ndr.customer_name.split(" ")[0] ?? "",
    brand: ndr.brand,
    items: ndr.items.map(({ name, qty }) => (qty > 1 ? `${name} x ${qty}` : name)).join(", "),
    amount: ndr.cod_amount,
    isCod: ndr.payment_mode === "COD",
  };
}

// The TMS profile is empty for a third of customers, and can hold codes we do not know.
function profileLanguage(code: string | null): Language {
  return code !== null && Object.hasOwn(replies, code) ? (code as Language) : "en";
}

// Tells the AI what we asked, without any personal data.
function questionInWords({ asked, form }: Memory): string {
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
