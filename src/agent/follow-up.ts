import { withLock } from "../lock.ts";
import { addEvent } from "../timeline.ts";
import { type ConversationRow, loadConversation, type Services, startConversation, toMemory, toOrder } from "./conversation.ts";
import { hourInIndia } from "./delivery.ts";
import { remind } from "./flow.ts";

// The agent's own initiative: write first, remind once, then leave it to the ops desk.
const CONTACT_WITHIN_HOURS = 24; // older failures are old news, and the desk has probably called already
const WAIT_MINUTES = 60; // before the reminder, and again before the ops desk
const REMINDER_HOURS = [9, 21] as const; // the first message goes out at once, a reminder can wait for morning
const BATCH = 20;

// Runs every minute, and at once when the TMS tells us about a new failure.
export async function contactNewCustomers(services: Services): Promise<number> {
  const { db, accounts, now = () => new Date() } = services;
  const { rows } = await db.query<{ ndr_id: string; awb: string }>(
    `select ndr_id, awb from ndrs n
     where account_id is null and attempted_at > $1::timestamptz - make_interval(hours => $2)
       and not exists (select from conversations where ndr_id = n.ndr_id)
       and not exists (select from opt_outs where phone = n.customer_phone) -- STOP covers all their orders
     order by attempted_at desc limit $3`,
    [now().toISOString(), CONTACT_WITHIN_HOURS, BATCH],
  );
  for (const { ndr_id, awb } of rows) {
    const { opted_out: isOptedOut } = await accounts.own.getShipment(awb);
    await startConversation(services, ndr_id, { isOptedOut });
  }
  return rows.length;
}

// One reminder for customers who went silent. "We don't spam", so never a second one.
export async function sendReminders(services: Services): Promise<number> {
  const { db, now = () => new Date() } = services;
  const [from, to] = REMINDER_HOURS;
  if (hourInIndia(now()) < from || hourInIndia(now()) >= to) return 0;
  return forEachSilent(services, "reminded_at is null", async (row) => {
    const { memory, reply } = remind(toOrder(row), toMemory(row), now());
    const { language: _, asked, outcome: __, ...data } = memory;
    await db.query(
      `with updated as (
         update conversations set state = $2, data = $3, reminded_at = $5 where id = $1
       ), logged as (
         insert into events (awb, type, actor) values ($6, 'REMINDER_SENT', 'agent')
       )
       insert into messages (conversation_id, sender, text, created_at) values ($1, 'agent', $4, $5)`,
      [row.id, asked, JSON.stringify(data), reply, now().toISOString(), row.awb],
    );
  });
}

// Still nothing after the reminder: the ops desk takes it. The customer gets no further message.
export async function handSilentToOps(services: Services): Promise<number> {
  return forEachSilent(services, "reminded_at is not null", async ({ id, awb }) => {
    await services.db.query("update conversations set outcome = 'handed_over' where id = $1", [id]);
    await addEvent(services.db, awb, { type: "HANDED_TO_OPS", actor: "agent", detail: { reason: "no_reply" } });
  });
}

// Conversations where we spoke last and the customer has been silent for WAIT_MINUTES.
async function forEachSilent({ db, now = () => new Date() }: Services, condition: string, job: (row: ConversationRow) => Promise<void>): Promise<number> {
  const isSilent = `outcome is null and handled_by = 'agent' and ${condition} and (
    select sender <> 'customer' and created_at < $1::timestamptz - make_interval(mins => ${WAIT_MINUTES})
    from messages where conversation_id = c.id order by id desc limit 1)`;
  const time = now().toISOString();
  const { rows } = await db.query<{ id: string }>(`select id from conversations c where ${isSilent} order by created_at limit ${BATCH}`, [time]);
  for (const { id } of rows) {
    // Same lock as incoming messages, and a second look: the customer may be answering right now.
    await withLock(`conversation:${id}`, async () => {
      const { rows: [still] } = await db.query<{ id: string }>(`select id from conversations c where ${isSilent} and id = $2`, [time, id]);
      const row = still && (await loadConversation(db, still.id));
      if (row) await job(row);
    });
  }
  return rows.length;
}
