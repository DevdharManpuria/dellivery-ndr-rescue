import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { AiReader } from "../src/agent/ai.ts";
import { receiveMessage, type Services, startConversation } from "../src/agent/conversation.ts";
import { saveNdrs } from "../src/ndr-feed.ts";
import { getTimeline } from "../src/timeline.ts";
import { TmsClient } from "../src/tms/client.ts";
import { resumePendingWrites } from "../src/tms/write-back.ts";
import { FakeTms, makeNdr } from "./fake-tms.ts";
import { testDb } from "./helpers.ts";

const now = () => new Date("2026-12-25T10:00:00+05:30");
const noAi: AiReader = { read: async () => undefined };

async function setup(t: TestContext, changes = {}, ai = noAi) {
  const tms = new FakeTms();
  t.after(() => tms.stop());
  const client = new TmsClient({ baseUrl: await tms.start(), apiKey: "test", backoffMs: 1, timeoutMs: 200 });
  const db = await testDb();
  await saveNdrs(db, [makeNdr(1, changes)]);
  const services: Services = { db, tms: client, ai, now };
  const { id, messages } = await startConversation(services, "NDR1");
  return { tms, db, services, id, opening: messages[0]!, say: (text: string) => receiveMessage(services, id, text) };
}

test("a whole rescue: message, yes, booked, and all of it on the timeline", async (t) => {
  const { tms, db, id, opening, say } = await setup(t);
  assert.match(opening, /^Hi Test, this is Dellivery/);
  assert.match((await say("tomorrow evening"))![0]!, /Is this right/);
  assert.match((await say("yes"))![0]!, /booked for Saturday 26 December/);

  assert.deepEqual(tms.saved, [{ awb: "AWB1", action: "reattempt", body: { date: "2026-12-26", slot: "evening" } }]);
  const events = (await getTimeline(db, "AWB1")).map((event) => event.type);
  assert.deepEqual(events, ["DELIVERY_FAILED", "CUSTOMER_CONTACTED", "REATTEMPT_SCHEDULED"]);
  const { rows: [saved] } = await db.query<{ outcome: string; resolved_at: Date }>("select * from conversations where id = $1", [id]);
  assert.equal(saved?.outcome, "rescheduled");
  assert.ok(saved?.resolved_at);
  const { rows } = await db.query<{ sender: string }>("select sender from messages order by id");
  assert.deepEqual(rows.map((row) => row.sender), ["agent", "customer", "agent", "customer", "agent"]);
});

test("a lost TMS answer and a double tap on yes still book once", async (t) => {
  const { tms, say } = await setup(t);
  await say("tomorrow evening");
  tms.failures = ["lost", "500"];
  const answers = await Promise.all([say("yes"), say("yes")]);
  assert.match(answers[0]![0]!, /booked/);
  assert.match(answers[1]![0]!, /booked/);
  assert.equal(tms.saved.length, 1);
});

test("starting twice does not message the customer twice", async (t) => {
  const { db, services, id } = await setup(t);
  assert.deepEqual(await startConversation(services, "NDR1"), { id, messages: [] });
  const { rows } = await db.query("select * from messages");
  assert.equal(rows.length, 1);
});

test("the first message uses the customer's language, or English if we do not know it", async (t) => {
  const customer = { name: "Asha Rao", phone: "9000000001" };
  assert.match((await setup(t, { customer: { ...customer, preferred_language: "ta" } })).opening, /வணக்கம் Asha/);
  assert.match((await setup(t, { customer: { ...customer, preferred_language: "xx" } })).opening, /Hi Asha/);
  assert.match((await setup(t, { customer: { ...customer, preferred_language: null } })).opening, /Hi Asha/);
});

test("the agent stays quiet while a person handles the conversation", async (t) => {
  const { db, say } = await setup(t);
  await db.query("update conversations set handled_by = 'human'");
  assert.deepEqual(await say("tomorrow evening"), []);
  const { rows } = await db.query("select * from messages where sender = 'customer'");
  assert.equal(rows.length, 1); // but the message is kept
});

test("STOP is saved in the TMS and in our own list, even while a person handles the chat", async (t) => {
  const { tms, db, say } = await setup(t);
  await db.query("update conversations set handled_by = 'human'");
  assert.deepEqual(await say("STOP"), ["Okay, we will not message you again."]);
  assert.deepEqual(await say("hello"), []);
  assert.deepEqual(tms.saved.map((write) => write.action), ["opt-out"]);
  const { rows } = await db.query("select phone, awb from opt_outs");
  assert.deepEqual(rows, [{ phone: "9000000001", awb: "AWB1" }]);
});

test("STOP holds while the TMS is down, and a booking confirmed before it still goes first", async (t) => {
  const { tms, db, services, say } = await setup(t);
  await say("tomorrow evening");
  tms.failures = Array(15).fill("500"); // both the booking and the opt-out fail
  await say("yes");
  assert.deepEqual(await say("STOP"), ["Okay, we will not message you again."]);
  assert.deepEqual(await say("hello"), []);
  assert.equal(tms.saved.length, 0);
  tms.failures = [];
  await resumePendingWrites(db, services.tms); // the TMS is back
  assert.deepEqual(tms.saved.map((write) => write.action), ["reattempt", "opt-out"]);
});

test("AI calls are counted, and the AI never sees the name", async (t) => {
  const seen: string[] = [];
  const ai: AiReader = {
    read: async (message) => (seen.push(message), { signals: [], day: { offset: 1 }, slot: "evening", usage: { model: "m", inputTokens: 300, outputTokens: 20 } }),
  };
  const { db, say } = await setup(t, {}, ai);
  assert.match((await say("Test here, once I'm back from office the day following this one"))![0]!, /Saturday 26 December, evening/);
  assert.deepEqual(seen.map((message) => /Test/.test(message)), [false]);
  const { rows } = await db.query<{ input_tokens: number }>("select input_tokens from ai_calls");
  assert.deepEqual(rows, [{ input_tokens: 300 }]);
});

test("when something breaks, the customer gets an answer and the ops desk is told", async (t) => {
  const { tms, db, say } = await setup(t, { reason_code: "ADDRESS_ISSUE" });
  tms.failures = Array(5).fill("500"); // the pincode check never answers
  assert.match((await say("Flat 1, Park Road, near the temple, 411021"))![0]!, /Our team will look at this/);
  assert.equal((await getTimeline(db, "AWB1")).at(-1)?.type, "HANDED_TO_OPS");
});

test("an unknown conversation gives nothing", async (t) => {
  const { services } = await setup(t);
  assert.equal(await receiveMessage(services, "00000000-0000-0000-0000-000000000000", "hi"), undefined);
});
