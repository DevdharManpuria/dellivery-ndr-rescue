import type { Db } from "../db.ts";
import { withLock } from "../lock.ts";
import { type Actor, addEvent } from "../timeline.ts";
import type { TmsAccounts } from "./accounts.ts";
import { type TmsClient, TmsRejected, TmsUnavailable } from "./client.ts";

export type Slot = "morning" | "afternoon" | "evening";

export type Write =
  | { action: "reattempt"; body: { date: string; slot: Slot } }
  | { action: "address"; body: { line1: string; landmark: string; pincode: string; city?: string } }
  | { action: "payment-mode"; body: { mode: "prepaid" } }
  | { action: "rto"; body: { reason: string } }
  | { action: "opt-out"; body: Record<string, never> };

export type WriteResult =
  | { status: "saved" }
  | { status: "pending" } // the TMS is down; we keep trying in the background
  | { status: "rejected"; code: string };

export interface Target {
  awb: string;
  conversationId: string;
}

interface WriteRow {
  id: string;
  idempotency_key: string;
  conversation_id: string;
  awb: string;
  action: Write["action"];
  body: Record<string, string>;
  actor: Actor;
  status: string;
}

const EVENT_NAMES: Record<Write["action"], string> = {
  reattempt: "REATTEMPT_SCHEDULED",
  address: "ADDRESS_UPDATED",
  "payment-mode": "PAYMENT_LINK_SENT",
  rto: "RTO_CONFIRMED",
  "opt-out": "CUSTOMER_OPTED_OUT",
};

// Saves the decision, then sends it. Safe to call twice: the same decision is only written once.
export function writeBack(db: Db, tms: TmsClient, target: Target, write: Write, actor: Actor = "agent"): Promise<WriteResult> {
  return withLock(`tms:${target.awb}`, async () => {
    // After an opt-out the TMS refuses re-attempts, so a booking the customer confirmed earlier goes first.
    if (write.action === "opt-out") await sendWaiting(db, tms, target.awb);
    const row = await recordDecision(db, target, write, actor);
    return row.status === "saved" ? { status: "saved" } : send(db, tms, row);
  });
}

// Called every so often, to finish writes that were cut off by a crash or a long TMS outage.
export async function resumePendingWrites(db: Db, accounts: TmsAccounts): Promise<void> {
  const { rows } = await db.query<{ awb: string; account_id: string | null }>(
    `select w.awb, account_id from tms_writes w join conversations c on c.id = w.conversation_id join ndrs using (ndr_id)
     where status = 'pending' group by w.awb, account_id order by min(w.id) limit 20`,
  );
  for (const { awb, account_id } of rows) {
    const tms = await accounts.forId(account_id);
    await withLock(`tms:${awb}`, () => sendWaiting(db, tms, awb));
  }
}

// Sends what is waiting for one shipment, oldest first. Stops at the first failure to keep the order.
async function sendWaiting(db: Db, tms: TmsClient, awb: string): Promise<void> {
  const { rows } = await db.query<WriteRow>("select * from tms_writes where awb = $1 and status = 'pending' order by id", [awb]);
  for (const row of rows) {
    const { status } = await send(db, tms, row);
    if (status === "pending") return;
    // We told the customer "noted", and now it cannot be done. A person has to tell them.
    if (status === "rejected") {
      const { rows } = await db.query("update conversations set outcome = 'handed_over', resolved_at = null where id = $1 and outcome <> 'opted_out' returning id", [row.conversation_id]);
      if (rows.length) await addEvent(db, awb, { type: "HANDED_TO_OPS", actor: "system", detail: { reason: "tms_problem" } });
    }
  }
}

async function recordDecision(db: Db, { awb, conversationId }: Target, write: Write, actor: Actor): Promise<WriteRow> {
  // A re-attempt and a return undo each other, so they count as one line of decisions.
  const related = write.action === "reattempt" || write.action === "rto" ? ["reattempt", "rto"] : [write.action];
  const body = JSON.stringify(write.body);

  const { rows: [latest] } = await db.query<WriteRow & { same: boolean }>(
    `select *, (action = $3 and body = $4::jsonb) as same from tms_writes
     where conversation_id = $1 and action = any($2::text[]) order by id desc limit 1`,
    [conversationId, related, write.action, body],
  );
  // Same decision again, such as a double tap or a retry: reuse its row and its key.
  if (latest?.same && latest.status !== "rejected") return latest;

  // A new decision gets the next number, so a new key. An older one still waiting must never be sent now.
  // The conversation id is random, so two databases or two test runs can never make the same key.
  const { rows: [row] } = await db.query<WriteRow>(
    `with replaced as (
       update tms_writes set status = 'replaced', finished_at = now()
       where awb = $1 and action = any($2::text[]) and status = 'pending'
     )
     insert into tms_writes (awb, conversation_id, action, body, actor, idempotency_key)
     select $1, $6, $3, $4::jsonb, $5, $6::uuid || ':' || $3 || ':' || (count(*) + 1)
     from tms_writes where conversation_id = $6 and action = $3
     returning *`,
    [awb, related, write.action, body, actor, conversationId],
  );
  return row!;
}

async function send(db: Db, tms: TmsClient, row: WriteRow): Promise<WriteResult> {
  try {
    await tms.write(row.awb, row.action, row.body, row.idempotency_key);
  } catch (error) {
    if (error instanceof TmsUnavailable) return { status: "pending" };
    if (!(error instanceof TmsRejected)) throw error;
    await finish(db, row, "rejected", "TMS_REJECTED", { action: row.action, code: error.code });
    return { status: "rejected", code: error.code };
  }
  // The timeline shows only the pincode of an address, to keep personal data in one place.
  const detail = row.action === "address" ? { pincode: row.body.pincode } : row.body;
  await finish(db, row, "saved", EVENT_NAMES[row.action], detail);
  return { status: "saved" };
}

// Closes the row and adds the timeline event together, and only if the row was still open.
async function finish(db: Db, row: WriteRow, status: string, event: string, detail: object): Promise<void> {
  await db.query(
    `with closed as (
       update tms_writes set status = $2, finished_at = now() where id = $1 and status = 'pending' returning awb, actor
     )
     insert into events (awb, type, actor, detail) select awb, $3, actor, $4::jsonb from closed`,
    [row.id, status, event, JSON.stringify(detail)],
  );
}
