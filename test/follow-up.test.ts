import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { receiveMessage } from "../src/agent/conversation.ts";
import { contactNewCustomers, handSilentToOps, sendReminders } from "../src/agent/follow-up.ts";
import { saveNdrs } from "../src/ndr-feed.ts";
import { getTimeline } from "../src/timeline.ts";
import { resumePendingWrites } from "../src/tms/write-back.ts";
import { makeNdr } from "./fake-tms.ts";
import { addConversation, startServices } from "./helpers.ts";

const START = "2026-12-25T10:00:00+05:30"; // a Friday

// A clock the test can move.
async function setup(t: TestContext) {
  const { tms, db, services } = await startServices(t);
  let time = new Date(START);
  services.now = () => time;
  return {
    tms, db, services,
    pass(minutes: number) {
      time = new Date(time.getTime() + minutes * 60_000);
    },
    // The same order as the server: ops desk first, then reminders.
    async everyMinute() {
      return { toOps: await handSilentToOps(services), reminded: await sendReminders(services) };
    },
    texts: async () => (await db.query<{ text: string }>("select text from messages where sender = 'agent' order by id")).rows.map((row) => row.text),
    outcome: async () => (await db.query<{ outcome: string | null }>("select outcome from conversations")).rows[0]?.outcome,
  };
}

test("new failures are contacted once; old ones, STOP numbers and test accounts are not", async (t) => {
  const { tms, db, services } = await setup(t);
  const customer = (phone: string) => ({ customer: { name: "Asha", phone, preferred_language: "en" } });
  tms.ndrs = [
    makeNdr(1),
    makeNdr(2, { attempted_at: "2026-12-23T05:00:00.000Z" }), // two days ago
    makeNdr(3, customer("9111111111")), // said STOP on another order
    makeNdr(4), // said STOP on this one, recorded in the TMS only
  ];
  tms.optedOut.add("AWB4");
  await saveNdrs(db, tms.ndrs);
  await db.query("insert into tms_accounts values ('theirs', 'x')");
  await saveNdrs(db, [makeNdr(5)], "theirs");
  await db.query("insert into opt_outs (phone, awb) values ('9111111111', 'AWB0')");

  await contactNewCustomers(services);
  assert.equal(await contactNewCustomers(services), 0);
  const { rows } = await db.query("select ndr_id, count(m.id)::int as messages from conversations c left join messages m on m.conversation_id = c.id group by ndr_id order by ndr_id");
  assert.deepEqual(rows, [{ ndr_id: "NDR1", messages: 1 }, { ndr_id: "NDR4", messages: 0 }]);
});

test("a silent customer gets one reminder, then the ops desk takes over without another message", async (t) => {
  const { db, services, pass, everyMinute, texts, outcome } = await setup(t);
  await addConversation(services, 1);
  pass(59);
  assert.deepEqual(await everyMinute(), { toOps: 0, reminded: 0 });
  pass(2);
  assert.deepEqual(await everyMinute(), { toOps: 0, reminded: 1 });
  assert.match((await texts())[1]!, /^A short reminder about your Test Brand order\. Which day/);

  pass(30);
  assert.deepEqual(await everyMinute(), { toOps: 0, reminded: 0 });
  pass(31);
  assert.deepEqual(await everyMinute(), { toOps: 1, reminded: 0 });
  assert.equal(await outcome(), "handed_over");
  assert.equal((await texts()).length, 2);
  const events = await getTimeline(db, "AWB1");
  assert.deepEqual(events.map((event) => event.type), ["DELIVERY_FAILED", "CUSTOMER_CONTACTED", "REMINDER_SENT", "HANDED_TO_OPS"]);
  assert.deepEqual(events.at(-1)?.detail, { reason: "no_reply" });
});

test("silence in the middle repeats the open question, and checks the time again", async (t) => {
  const { services, pass, everyMinute, texts } = await setup(t);
  const { id } = await addConversation(services, 1);
  await receiveMessage(services, id, "today afternoon"); // at 10 AM this is fine
  pass(150); // now it is 12:30 and the afternoon has started
  await everyMinute();
  assert.match((await texts()).at(-1)!, /reminder.*too late for this afternoon.*Friday 25 December, evening/s);
  await receiveMessage(services, id, "yes");
  assert.match((await texts()).at(-1)!, /booked for Friday 25 December, evening/);
  pass(300);
  assert.deepEqual(await everyMinute(), { toOps: 0, reminded: 0 }); // finished, so we leave them alone
});

test("no reminder at night; it goes out in the morning", async (t) => {
  const { services, pass, everyMinute } = await setup(t);
  pass(12 * 60); // 10 PM
  await addConversation(services, 1);
  pass(120); // midnight
  assert.deepEqual(await everyMinute(), { toOps: 0, reminded: 0 });
  pass(9 * 60); // 9 AM
  assert.deepEqual(await everyMinute(), { toOps: 0, reminded: 1 });
});

test("nobody is reminded after STOP, after anger, or while a person is chatting", async (t) => {
  const { db, services, pass, everyMinute } = await setup(t);
  for (const [n, message] of [[1, "STOP"], [2, "useless idiots"], [3, "tomorrow"]] as const) {
    const { id } = await addConversation(services, n);
    await receiveMessage(services, id, message);
    if (n === 3) await db.query("update conversations set handled_by = 'human' where id = $1", [id]);
  }
  pass(90);
  assert.deepEqual(await everyMinute(), { toOps: 0, reminded: 0 });
});

test("a booking we noted during an outage and the TMS refuses later goes to the ops desk", async (t) => {
  const { tms, db, services, outcome } = await setup(t);
  const { id } = await addConversation(services, 1);
  await receiveMessage(services, id, "tomorrow evening");
  tms.failures = Array(5).fill("500");
  await receiveMessage(services, id, "yes");
  assert.equal(await outcome(), "rescheduled");
  tms.failures = [];
  await db.query(`update tms_writes set body = '{"date":"2026-12-27","slot":"evening"}'`); // the fake TMS refuses this date
  await resumePendingWrites(db, services.accounts);
  assert.equal(await outcome(), "handed_over");
});
