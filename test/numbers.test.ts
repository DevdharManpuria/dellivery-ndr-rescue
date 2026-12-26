import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { receiveMessage, startConversation } from "../src/agent/conversation.ts";
import { countNumbers, median } from "../src/desk/numbers.ts";
import { saveNdrs } from "../src/ndr-feed.ts";
import { makeNdr } from "./fake-tms.ts";
import { addConversation, startApp, startServices } from "./helpers.ts";

const AT_ONCE = "2026-12-25T04:30:00.000Z"; // the test clock: a delivery that fails right now

async function setup(t: TestContext) {
  const app = await startServices(t);
  const chat = async (n: number, texts: string[], changes = {}) => {
    const { id } = await addConversation(app.services, n, { attempted_at: AT_ONCE, ...changes });
    for (const text of texts) await receiveMessage(app.services, id, text);
    return id;
  };
  return { ...app, chat };
}

test("everyone we contacted is either rescued or in exactly one other group", async (t) => {
  const { db, chat } = await setup(t);
  await chat(1, ["tomorrow evening", "yes"]);
  await chat(2, ["tomorrow evening", "yes", "I want to talk to a person"]); // booked, so still rescued
  await chat(3, ["I never ordered this", "yes"], { reason_code: "CUSTOMER_REFUSED" });
  await chat(4, ["STOP"]);
  await chat(5, []);
  const numbers = await countNumbers(db, "");
  assert.deepEqual([numbers.contacted, numbers.answered, numbers.resolved, numbers.rescued], [5, 4, 3, 2]);
  assert.deepEqual(numbers.others, { returned: 1, opted_out: 1, working: 1 });
  assert.deepEqual(numbers.reasons, [
    { name: "CUSTOMER_NOT_REACHABLE", contacted: 4, answered: 3, rescued: 2 },
    { name: "CUSTOMER_REFUSED", contacted: 1, answered: 1, rescued: 0 },
  ]);
  assert.deepEqual(numbers.freight, { from: 300, to: 400 });
  assert.deepEqual(numbers.brands.map(({ rules, ...group }) => [group, rules.tone]), [[{ name: "Test Brand", contacted: 5, answered: 4, rescued: 2 }, "friendly"]]);
});

test("only a booking that is in the TMS counts, and a later return takes it back", async (t) => {
  const { db, tms, chat, services } = await setup(t);
  const id = await chat(1, ["tomorrow evening"]);
  tms.failures = Array(5).fill("500");
  await receiveMessage(services, id, "yes");
  const waiting = await countNumbers(db, "");
  assert.deepEqual([waiting.rescued, waiting.resolved, waiting.resolve_seconds], [0, 0, null]);
  tms.failures = [];
  const other = await chat(2, ["tomorrow evening", "yes"]);
  assert.equal((await countNumbers(db, "")).rescued, 1);
  await receiveMessage(services, other, "cancel the order, send it back");
  await receiveMessage(services, other, "yes");
  const { rescued, others } = await countNumbers(db, "");
  assert.deepEqual([rescued, others], [0, { working: 1, returned: 1 }]);
});

test("the cost includes the messages to customers who never answered", async (t) => {
  const { db, chat } = await setup(t);
  assert.equal((await countNumbers(db, "")).cost.per_rescue, null); // nothing yet, and no division by zero
  await chat(1, ["tomorrow evening", "yes"]); // 3 messages from us
  await chat(2, []); // 1 message
  await db.query("insert into ai_calls (conversation_id, model, input_tokens, output_tokens) select id, 'm', 1000000, 0 from conversations where ndr_id = 'NDR2'");
  const { cost } = await countNumbers(db, "");
  assert.equal(cost.sent, 4);
  assert.ok(Math.abs(cost.messages - 4 * 0.145) < 1e-9);
  assert.ok(Math.abs(cost.ai - 0.33 * 95) < 1e-9);
  assert.equal(cost.per_rescue, cost.total);
  assert.equal(cost.per_contact, cost.total / 2);
});

test("speed: failures from before the agent existed do not count, late first messages do", async (t) => {
  const { db, chat, services } = await setup(t);
  await chat(1, [], { attempted_at: "2026-12-24T12:00:00.000Z" }); // old when we started
  await chat(2, ["tomorrow evening"]);
  let time = new Date("2026-12-25T10:40:00+05:30");
  services.now = () => time;
  await chat(3, [], { attempted_at: "2026-12-25T10:05:00+05:30" }); // 35 minutes
  assert.deepEqual((await countNumbers(db, "")).first_message, { count: 2, within_30_minutes: 1 });

  time = new Date("2026-12-25T11:30:00+05:30");
  const { rows: [second] } = await db.query<{ id: string }>("select id from conversations where ndr_id = 'NDR2'");
  await receiveMessage(services, second!.id, "yes");
  assert.equal((await countNumbers(db, "")).resolve_seconds, 90 * 60);
});

test("the median is the middle, also for an even number of values", () => {
  assert.equal(median([]), null);
  assert.equal(median([100, 1, 3]), 3);
  assert.equal(median([1, 3, 5, 100]), 4);
});

test("customers, practice orders and automated tests can be counted apart, and bookings by the desk too", async (t) => {
  const { db, services, url } = await startApp(t);
  const { id } = await addConversation(services, 1);
  await db.query("update ndrs set is_demo = true");
  await db.query("insert into tms_accounts values ('theirs', 'x')");
  await saveNdrs(db, [makeNdr(2)], "theirs");
  await startConversation(services, "NDR2");
  await db.query("insert into tms_writes (idempotency_key, awb, conversation_id, action, body, actor, status) values ('k', 'AWB1', $1, 'reattempt', '{}', 'human', 'saved')", [id]);
  assert.deepEqual((await countNumbers(db, "")).sources, { customer: 0, practice: 1, test: 1 });
  assert.deepEqual((await countNumbers(db, "test")).contacted, 1);
  const { rescued, by_desk } = await countNumbers(db, "practice");
  assert.deepEqual([rescued, by_desk], [1, 1]);
  assert.equal((await fetch(`${url}/api/desk/numbers`)).status, 401);
});
