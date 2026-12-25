import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { receiveMessage } from "../src/agent/conversation.ts";
import { resumePendingWrites } from "../src/tms/write-back.ts";
import { makeNdr } from "./fake-tms.ts";
import { addConversation, startApp, startServices } from "./helpers.ts";

async function setup(t: TestContext) {
  const app = await startApp(t);
  app.tms.ndrs = [makeNdr(1), makeNdr(2, { reason_code: "ADDRESS_ISSUE" })];
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${app.url}/api/eval${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as { conversation_id: string; messages: { text: string }[]; error?: string } };
  };
  const start = (awb = "AWB1", key = "their-key") => post("/conversations", { awb, tms_api_key: key });
  const say = (id: string, text: string) => post(`/conversations/${id}/messages`, { text });
  return { ...app, post, start, say };
}

test("a whole conversation through the test hooks, with their own TMS key", async (t) => {
  const { tms, start, say } = await setup(t);
  const { body } = await start();
  assert.match(body.messages[0]!.text, /When|Which day/);
  assert.match((await say(body.conversation_id, "Kal shaam ko bhej do")).body.messages[0]!.text, /Saturday 26 December, shaam/);
  tms.failures = ["lost"]; // saved, but the answer never arrives
  assert.match((await say(body.conversation_id, "Haan sahi hai")).body.messages[0]!.text, /book ho gayi/);
  assert.deepEqual(tms.saved, [{ awb: "AWB1", action: "reattempt", body: { date: "2026-12-26", slot: "evening" } }]);
  assert.deepEqual([...new Set(tms.keys)], ["their-key"]);
});

test("starting again before any answer gives the same conversation, afterwards a new one", async (t) => {
  const { tms, start, say } = await setup(t);
  const first = (await start()).body;
  assert.deepEqual((await start()).body, first);

  for (const text of ["tomorrow evening", "yes"]) await say(first.conversation_id, text);
  const second = (await start()).body;
  assert.notEqual(second.conversation_id, first.conversation_id);
  assert.equal(second.messages.length, 1);
  for (const text of ["tomorrow evening", "yes"]) await say(second.conversation_id, text);
  assert.equal(tms.saved.length, 2); // a new test run is a new decision
});

test("after STOP the shipment is never messaged again, not even with a new start", async (t) => {
  const { start, say } = await setup(t);
  const { body } = await start();
  assert.equal((await say(body.conversation_id, "STOP")).body.messages.length, 1);
  assert.deepEqual((await say(body.conversation_id, "hello")).body.messages, []);
  assert.deepEqual((await start()).body.messages, []);
  assert.equal((await start("AWB2")).body.messages.length, 1); // same phone, but another test
});

test("clear answers when something is wrong", async (t) => {
  const { tms, post, start, say } = await setup(t);
  assert.equal((await post("/conversations", {})).status, 400);
  assert.equal((await start("AWB1", "wrong-key")).status, 401);
  assert.equal((await start("NOPE")).status, 404);
  assert.equal((await say("not-an-id", "hi")).status, 404);
  assert.equal((await say("00000000-0000-0000-0000-000000000000", "hi")).status, 404);
  const { body } = await start();
  assert.equal((await post(`/conversations/${body.conversation_id}/messages`, {})).status, 400);
  tms.failures = Array(10).fill("500");
  assert.equal((await start("AWB2")).status, 503);
});

test("after a restart we still know their key, and it is not readable in the database", async (t) => {
  const { tms, db, services, newAccounts } = await startServices(t);
  tms.ndrs = [makeNdr(1)];
  const { id: accountId } = services.accounts.forKey("their-key");
  await services.accounts.remember(accountId!, "their-key");
  const { id } = await addConversation(services, 1);
  await db.query("update conversations set account_id = $1", [accountId]);
  assert.doesNotMatch(JSON.stringify((await db.query("select * from tms_accounts")).rows), /their-key/);

  await receiveMessage(services, id, "tomorrow evening");
  tms.failures = Array(5).fill("500");
  await receiveMessage(services, id, "yes");
  assert.equal(tms.saved.length, 0);

  tms.failures = [];
  await resumePendingWrites(db, newAccounts()); // as after a restart: nothing left in memory
  assert.equal(tms.saved.length, 1);
  assert.equal(tms.keys.at(-1), "their-key");
});
