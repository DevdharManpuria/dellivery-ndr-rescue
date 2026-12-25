import type { Language } from "../agent/language.ts";
import { replies } from "../agent/replies/index.ts";
import { type Db, isoTime } from "../db.ts";
import { maskPii } from "../pii.ts";
import { type Actor, getTimeline } from "../timeline.ts";
import type { Viewer } from "./session.ts";

// What the ops desk sees. The console never gets the conversation id: whoever has it can open the
// customer's chat page and write as the customer. It uses `ref` instead: failed delivery + round.

export type Status = "needs_person" | "working" | "rescued" | "returned" | "opted_out" | "closed";
export type Source = "customer" | "practice" | "test";

const VIEWS = {
  needs_person: ["needs_person"],
  working: ["working"],
  rescued: ["rescued"],
  not_rescued: ["returned", "opted_out", "closed"],
  all: ["needs_person", "working", "rescued", "returned", "opted_out", "closed"],
} satisfies Record<string, Status[]>;
export type View = keyof typeof VIEWS;
export const isView = (value: string): value is View => Object.hasOwn(VIEWS, value);

export interface Filters {
  view: View;
  search: string;
  source: string;
  reason: string;
  language: string;
  limit: number;
}

interface Summary {
  ref: string;
  name: string;
  brand: string;
  source: Source;
  status: Status;
  reason_code: string; // why the delivery failed
  handover: string | null; // why the agent asked for a person
  language: Language;
}

export interface DeskRow extends Summary {
  at: string; // last message
  last: { sender: Sender; text: string } | null;
}

export interface DeskList {
  counts: Record<View, number>;
  rows: DeskRow[];
}

export interface DeskConversation extends Summary {
  phone: string | null; // null when the viewer is a guest
  address: string | null;
  awb: string;
  item: string;
  amount: number;
  payment: string;
  attempt_no: number;
  courier_remark: string | null;
  messages: { id: number; sender: Sender; text: string; at: string }[];
  events: { type: string; actor: Actor; detail: Record<string, unknown>; at: string }[];
  waiting: { action: string; body: Record<string, string> }[]; // decided, but not in the TMS yet
}

type Sender = "customer" | "agent" | "human";
type Found = Summary & Pick<DeskConversation, "awb" | "amount" | "payment" | "attempt_no" | "courier_remark"> & {
  id: string;
  phone: string;
  address: Address;
  address_words: string[];
  items: { name: string; qty: number }[];
};
interface Address {
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
}

// A booking counts as rescued only once it is in the TMS. Until then the agent is still working on it.
const FOUND = `select c.id, n.ndr_id || '-' || c.round as ref, n.awb, n.brand, n.customer_name as name, n.customer_phone as phone,
    n.reason_code, n.courier_remark, n.attempt_no, n.items, n.cod_amount as amount, n.payment_mode as payment, c.language, c.created_at,
    case when n.is_demo then 'practice' when n.account_id is not null then 'test' else 'customer' end as source,
    case when c.outcome = 'handed_over' then 'needs_person'
      when c.outcome is null then 'working'
      when c.outcome in ('rescheduled', 'returned') and exists (select from tms_writes where conversation_id = c.id and status = 'pending') then 'working'
      when c.outcome = 'rescheduled' then 'rescued'
      else c.outcome end as status,
    n.address || coalesce((select body from tms_writes where conversation_id = c.id and action = 'address' and status = 'saved' order by id desc limit 1), '{}') as address,
    -- every piece of an address the customer gave us, also when it is not saved yet
    array(select value from jsonb_each_text(n.address || coalesce(c.data->'form'->'address', '{}')) where key in ('line1', 'landmark')
      union select value from tms_writes w, jsonb_each_text(w.body) where w.conversation_id = c.id and action = 'address' and key in ('line1', 'landmark')) as address_words
  from conversations c join ndrs n using (ndr_id)`;

// The latest reason, because an agent can ask for a person more than once.
const HANDOVER = `left join lateral (
    select detail->>'reason' as handover from events
    where awb = f.awb and type = 'HANDED_TO_OPS' and f.status = 'needs_person' order by id desc limit 1
  ) why on true`;

export async function listConversations(db: Db, viewer: Viewer, { view, search, source, reason, language, limit }: Filters): Promise<DeskList> {
  // A guest does not see surnames and phone numbers, so a guest cannot search for them either.
  const searchable = viewer.role === "desk" ? "awb || ' ' || brand || ' ' || name || ' ' || phone" : "awb || ' ' || brand || ' ' || split_part(name, ' ', 1)";
  const matching = `with f as (
    select * from (${FOUND}) x
    where position(lower($1) in lower(${searchable})) > 0
      and $2 in ('', source) and $3 in ('', reason_code) and $4 in ('', language)
  )`;
  const filters = [search, source, reason, language];

  const [{ rows: found }, { rows: perStatus }] = await Promise.all([
    db.query<Found & { at: string; sender: Sender | null; text: string | null }>(
      `${matching}
       select f.*, handover, sender, text, ${isoTime("coalesce(last.created_at, f.created_at)")} as at
       from f ${HANDOVER}
       left join lateral (select sender, text, created_at from messages where conversation_id = f.id order by id desc limit 1) last on true
       where status = any($5::text[])
       -- people who are waiting for an answer come before people who never wrote back
       order by ($6 and handover is not distinct from 'no_reply'), coalesce(last.created_at, f.created_at) desc, f.id
       limit $7`,
      [...filters, VIEWS[view], view === "needs_person", limit],
    ),
    db.query<{ status: Status; count: number }>(`${matching} select status, count(*)::int as count from f group by status`, filters),
  ]);

  const countOf = (statuses: Status[]) => perStatus.reduce((sum, row) => sum + (statuses.includes(row.status) ? row.count : 0), 0);
  return {
    counts: Object.fromEntries(Object.entries(VIEWS).map(([name, statuses]) => [name, countOf(statuses)])) as Record<View, number>,
    rows: found.map((row) => ({ ...toSummary(row, viewer), at: row.at, last: row.sender && { sender: row.sender, text: textFor(viewer, row, row.sender, row.text!) } })),
  };
}

export async function findConversation(db: Db, viewer: Viewer, ref: string): Promise<DeskConversation | undefined> {
  const { rows: [row] } = await db.query<Found>(`select f.*, handover from (${FOUND}) f ${HANDOVER} where ref = $1`, [ref]);
  if (!row) return undefined;
  const [{ rows: messages }, events, { rows: waiting }] = await Promise.all([
    db.query<DeskConversation["messages"][number]>(`select id::int, sender, text, ${isoTime("created_at")} as at from messages where conversation_id = $1 order by id`, [row.id]),
    getTimeline(db, row.awb),
    db.query<DeskConversation["waiting"][number]>("select action, body from tms_writes where conversation_id = $1 and status = 'pending' order by id", [row.id]),
  ]);
  const isDesk = viewer.role === "desk";
  const { line1, landmark, city, pincode } = row.address;
  return {
    ...toSummary(row, viewer),
    phone: isDesk ? row.phone : null,
    address: isDesk ? [line1, landmark, `${city} ${pincode}`].filter(Boolean).join(", ") : null,
    awb: row.awb,
    item: row.items.map(({ name, qty }) => (qty > 1 ? `${name} x ${qty}` : name)).join(", "),
    amount: row.amount,
    payment: row.payment,
    attempt_no: row.attempt_no,
    courier_remark: row.courier_remark && textFor(viewer, row, "customer", row.courier_remark),
    messages: messages.map((message) => ({ ...message, text: textFor(viewer, row, message.sender, message.text) })),
    events: events.map((event) => ({ ...event, at: event.at.toISOString() })),
    waiting: waiting.map(({ action, body }) => ({ action, body: isDesk || action !== "address" ? body : {} })),
  };
}

// Only the fields a console may have. The conversation id stays behind.
function toSummary({ ref, name, brand, source, status, reason_code, handover, language }: Found, viewer: Viewer): Summary {
  return { ref, name: viewer.role === "desk" ? name : shortName(name), brand, source, status, reason_code, handover, language };
}

function shortName(name: string): string {
  const [first = "", ...others] = name.split(" ");
  return [first, ...others.map((part) => `${part.slice(0, 1)}.`)].join(" ");
}

// The agent writes fixed sentences, so we know exactly where an address can be: after this label.
const ADDRESS_LABELS = Object.values(replies).map((say) => say.detailAddress("@", "", "").split("@")[0]!);

// Guests read the chats without phone numbers, addresses and surnames.
function textFor(viewer: Viewer, { name, address, address_words }: Found, sender: Sender, text: string): string {
  if (viewer.role === "desk") return text;
  if (sender === "agent") {
    return text.split("\n").map((line) => {
      const label = ADDRESS_LABELS.find((start) => line.startsWith(start));
      return label ? `${label}[hidden]` : line;
    }).join("\n");
  }
  const withoutKnown = address_words.filter(Boolean).reduce((rest, words) => rest.replaceAll(words, "[ADDRESS]"), text);
  const surname = name.split(" ").slice(1).join(" ");
  return maskPii(withoutKnown, { name: surname, addressLine: address.line1 }).replace(/\[([A-Z]+)\]/g, (_, what: string) => `[${what.toLowerCase()} hidden]`);
}
