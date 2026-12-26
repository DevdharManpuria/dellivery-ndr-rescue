import { brandRules } from "../brands.ts";
import type { Db } from "../db.ts";
import { withLock } from "../lock.ts";
import { logError } from "../pii.ts";
import { addEvent } from "../timeline.ts";
import type { TmsAccounts } from "../tms/accounts.ts";
import { writeBack } from "../tms/write-back.ts";
import type { AiReader } from "./ai.ts";
import { readWithRules } from "./rules.ts";
import { type Memory, openConversation, type Order, type Outcome, questionInWords, takeTurn, type Tools, type Turn } from "./flow.ts";
import type { Language } from "./language.ts";
import { replies } from "./replies/index.ts";
import { type Reading, understand } from "./understand.ts";

export interface Services {
  db: Db;
  accounts: TmsAccounts;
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
  address: { line1: string; city: string; pincode: string };
  items: { name: string; qty: number }[];
  is_demo: boolean;
}

export interface ConversationRow extends NdrRow {
  id: string;
  account_id: string | null;
  round: number;
  language: Language;
  state: Memory["asked"];
  data: Pick<Memory, "heardLanguage" | "form" | "saved" | "stuck">;
  outcome: Outcome | null;
  handled_by: "agent" | "human";
  handler: string | null; // who at the desk is answering
}

export interface Started {
  id: string;
  isNew: boolean;
  messages: string[];
}

interface StartOptions {
  isOptedOut?: boolean;
  canRestart?: boolean; // only for the automated tests: begin again on the same shipment
}

const MAX_LENGTH = 2_000; // nobody types this much, so the rest is cut off

// Sends the first message for a failed delivery. Calling it twice does not message the customer twice.
export function startConversation(
  { db, now = () => new Date() }: Services, ndrId: string,
  { isOptedOut = false, canRestart = false }: StartOptions = {},
): Promise<Started> {
  return withLock(`start:${ndrId}`, async () => {
    const { rows: [last] } = await db.query<{ id: string; round: number; is_untouched: boolean }>(
      `select id, round, outcome is null and handled_by = 'agent'
         and not exists (select from messages where conversation_id = c.id and sender = 'customer') as is_untouched
       from conversations c where ndr_id = $1 order by round desc limit 1`,
      [ndrId],
    );
    if (last && (!canRestart || (last.is_untouched && !isOptedOut))) {
      const { rows } = await db.query<{ text: string }>("select text from messages where conversation_id = $1 and sender = 'agent' order by id", [last.id]);
      return { id: last.id, isNew: false, messages: rows.map((row) => row.text) };
    }

    const { rows: [ndr] } = await db.query<NdrRow>("select * from ndrs where ndr_id = $1", [ndrId]);
    if (!ndr) throw new Error(`Unknown NDR ${ndrId}`);
    const { memory, reply } = openConversation(toOrder(ndr), profileLanguage(ndr.preferred_language), now());
    const { language, asked, outcome: _, ...data } = memory;
    const text = isOptedOut ? null : reply!; // they said STOP before, so we may not even say hello
    // One statement, so we never have a conversation without its first message.
    const { rows: [added] } = await db.query<{ id: string }>(
      `with started as (
         insert into conversations (ndr_id, language, state, data, round, created_at, outcome)
         values ($1, $2, $3, $4, $7, $8, case when $5::text is null then 'opted_out' end) returning id
       ), logged as (
         insert into events (awb, type, actor, detail)
         select $6, 'CUSTOMER_CONTACTED', 'agent', jsonb_build_object('language', $2::text) where $5::text is not null
       ), sent as (
         insert into messages (conversation_id, sender, text, created_at) select id, 'agent', $5, $8 from started where $5::text is not null
       )
       select id from started`,
      [ndrId, language, asked, JSON.stringify(data), text, ndr.awb, (last?.round ?? 0) + 1, now().toISOString()],
    );
    return { id: added!.id, isNew: true, messages: text === null ? [] : [text] };
  });
}

// Handles one customer message and gives our replies. Two messages sent quickly are handled in order.
// Gives undefined if there is no such conversation. `clientId` is the id the chat page gave the message.
export function receiveMessage(services: Services, id: string, message: string, clientId?: string): Promise<string[] | undefined> {
  const text = message.trim().slice(0, MAX_LENGTH);
  return withLock(`conversation:${id}`, async () => {
    const { db, now = () => new Date() } = services;
    const row = await loadConversation(db, id);
    if (!row) return undefined;
    if (!(await saveIncoming(db, id, text, now(), clientId))) return [];
    // A person is answering, so the agent stays quiet. Except for STOP, which must always work.
    if (row.handled_by === "human" && !readWithRules(text).signals.includes("stop")) return [];

    return answer(services, row, text);
  });
}

// The agent reads a saved message, acts and replies. Only call this while holding the conversation's lock.
export async function answer(services: Services, row: ConversationRow, text: string): Promise<string[]> {
  const { db, now = () => new Date() } = services;
  const before = toMemory(row);
  const turn = await think(services, row, before, text);
  await saveTurn(db, row, before, turn, now());
  return turn.reply ? [turn.reply] : [];
}

// Gives false for a message we have already answered: the page sent it again because our answer got lost.
async function saveIncoming(db: Db, id: string, text: string, now: Date, clientId?: string): Promise<boolean> {
  const { rows: added } = await db.query(
    `insert into messages (conversation_id, sender, text, created_at, client_id) values ($1, 'customer', $2, $3, $4)
     on conflict (conversation_id, client_id) do nothing returning id`,
    [id, text, now.toISOString(), clientId ?? null],
  );
  if (added.length) return true;
  // If nothing came after it, we stopped halfway the first time. Then it still needs an answer.
  const { rows: [last] } = await db.query<{ client_id: string | null }>("select client_id from messages where conversation_id = $1 order by id desc limit 1", [id]);
  return last?.client_id === clientId;
}

export async function loadConversation(db: Db, id: string): Promise<ConversationRow | undefined> {
  const { rows } = await db.query<ConversationRow>("select n.*, c.* from conversations c join ndrs n using (ndr_id) where c.id = $1", [id]);
  return rows[0];
}

export function toMemory({ data, language, state, outcome }: ConversationRow): Memory {
  return { ...data, language, asked: state, ...(outcome && { outcome }) };
}

// What the agent or a person can do in the TMS for this conversation.
export async function toolsFor({ db, accounts }: Services, row: ConversationRow, actor: "agent" | "human"): Promise<Tools> {
  const tms = await accounts.forId(row.account_id);
  return {
    isServiceable: (pincode) => tms.isServiceable(pincode),
    write: async (write) => {
      // Test and practice orders share one phone number, so a STOP from one may not silence the others.
      if (write.action === "opt-out" && row.account_id === null && !row.is_demo) await rememberOptOut(db, row); // ours first, in case the TMS is down
      return writeBack(db, tms, { awb: row.awb, conversationId: row.id }, write, actor);
    },
  };
}

async function think(services: Services, row: ConversationRow, before: Memory, text: string): Promise<Turn> {
  const { db, ai, now = () => new Date() } = services;
  const tools = await toolsFor(services, row, "agent");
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
    return { memory: { ...before, outcome: "handed_over" }, reply: replies[before.language].handover, reason: "tms_problem" };
  }
}

export async function saveTurn(db: Db, row: ConversationRow, before: Memory, { memory, reply, reason }: Turn, now: Date, sender = "agent"): Promise<void> {
  const { language, asked, outcome, ...data } = memory;
  const isDone = outcome === "rescheduled" || outcome === "returned";
  await db.query(
    `with updated as (
       update conversations set language = $2, state = $3, data = $4, outcome = $5,
         resolved_at = case when $6 then coalesce(resolved_at, $8) end
       where id = $1
     )
     insert into messages (conversation_id, sender, text, created_at) select $1, $9, $7, $8 where $7::text is not null`,
    [row.id, language, asked, JSON.stringify(data), outcome ?? null, isDone, reply ?? null, now.toISOString(), sender],
  );
  const event = { handed_over: "HANDED_TO_OPS", closed: "CLOSED_POLITELY" }[outcome as string];
  if (event && outcome !== before.outcome) await addEvent(db, row.awb, { type: event, actor: "agent", detail: reason && { reason } });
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

export function toOrder(ndr: NdrRow): Order {
  return {
    reason: ndr.reason_code,
    name: ndr.customer_name.split(" ")[0] ?? "",
    brand: ndr.brand,
    rules: brandRules(ndr.brand),
    items: ndr.items.map(({ name, qty }) => (qty > 1 ? `${name} x ${qty}` : name)).join(", "),
    amount: ndr.cod_amount,
    isCod: ndr.payment_mode === "COD",
  };
}

// The TMS profile is empty for a third of customers, and can hold codes we do not know.
function profileLanguage(code: string | null): Language {
  return code !== null && Object.hasOwn(replies, code) ? (code as Language) : "en";
}
