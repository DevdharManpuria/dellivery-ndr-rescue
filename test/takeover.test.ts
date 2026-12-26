import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { receiveMessage } from "../src/agent/conversation.ts";
import { handSilentToOps, sendReminders } from "../src/agent/follow-up.ts";
import type { DeskConversation } from "../src/desk/conversations.ts";
import { addConversation, startApp } from "./helpers.ts";

// One conversation, and people from the desk who work on it.
async function setup(t: TestContext, changes = {}) {
  const app = await startApp(t);
  const { id } = await addConversation(app.services, 1, changes);
  const request = async (path: string, cookie = "", body?: object) => {
    const res = await fetch(`${app.url}/api/desk${path}`, { headers: { cookie, "content-type": "application/json" }, ...(body && { method: "POST", body: JSON.stringify(body) }) });
    const text = await res.text();
    return { status: res.status, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "", body: text.startsWith("{") ? JSON.parse(text) : text };
  };
  const signIn = async (name?: string) => {
    const { cookie } = await request("/session", "", name ? { name, password: "correct horse" } : { guest: true });
    const post = (step: string, body: object = {}) => request(`/conversations/NDR1-1/${step}`, cookie, body);
    return {
      takeOver: () => post("take-over"),
      giveBack: () => post("give-back"),
      write: (text: string, more = {}) => post("messages", { text, client_id: randomUUID(), ...more }),
      agree: (body: object) => post("agreement", body),
      chat: async () => (await request("/conversations/NDR1-1", cookie)).body as DeskConversation,
    };
  };
  const say = (text: string) => receiveMessage(app.services, id, text);
  const last = async () => (await app.db.query<{ sender: string; text: string }>("select sender, text from messages order by id desc limit 1")).rows[0]!;
  return { ...app, id, signIn, say, last };
}

test("after a takeover the agent is silent and the customer gets the person's messages", async (t) => {
  const { signIn, say, last } = await setup(t);
  const fatima = await signIn("Fatima");
  assert.equal((await fatima.write("hello")).status, 409); // first take over
  assert.equal((await fatima.takeOver()).status, 204);
  assert.deepEqual(await say("tomorrow evening"), []);
  let chat = await fatima.chat();
  assert.deepEqual([chat.status, chat.handler, chat.is_waiting, chat.is_mine], ["with_desk", "Fatima", true, true]);
  assert.equal((await fatima.write("I am Fatima, sorry for the trouble")).status, 204);
  assert.deepEqual(await last(), { sender: "human", text: "I am Fatima, sorry for the trouble" });
  chat = await fatima.chat();
  assert.equal(chat.is_waiting, false);
  assert.deepEqual(chat.events.at(-1), { ...chat.events.at(-1), type: "TAKEN_OVER", actor: "human", detail: { by: "Fatima" } });
});

test("two people cannot answer the same customer", async (t) => {
  const { signIn } = await setup(t);
  const [fatima, ravi] = [await signIn("Fatima"), await signIn("Ravi")];
  await fatima.takeOver();
  assert.match((await ravi.write("hello")).body.error, /Someone else is answering/);
  assert.equal((await ravi.giveBack()).status, 409);
  await ravi.takeOver(); // on purpose, and it is on the timeline
  assert.equal((await ravi.write("hello")).status, 204);
  assert.equal((await fatima.write("hello")).status, 409);
  assert.deepEqual((await ravi.chat()).events.slice(-2).map(({ detail }) => detail), [{ by: "Fatima" }, { by: "Ravi" }]);
});

test("STOP wins from everyone, also when it arrives in the same moment", async (t) => {
  const { db, signIn, say } = await setup(t);
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  const [stopped, written] = await Promise.all([say("STOP"), fatima.write("Are you there?")]);
  assert.equal(stopped?.length, 1);
  const { rows } = await db.query<{ sender: string }>("select sender from messages order by id");
  const afterStop = rows.slice(rows.findIndex(({ sender }) => sender === "customer") + 1).map(({ sender }) => sender);
  assert.deepEqual(afterStop, ["agent"], `the desk got ${written.status}`); // only the one confirmation

  for (const attempt of [fatima.write("Sorry!"), fatima.takeOver(), fatima.giveBack(), fatima.agree({ kind: "time", date: "2026-12-26", slot: "evening" })]) {
    assert.match((await attempt).body.error, /said STOP/);
  }
  assert.equal((await fatima.chat()).status, "opted_out");
});

test("STOP on one order also blocks the desk on the customer's other orders", async (t) => {
  const { db, signIn } = await setup(t);
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  await db.query("insert into opt_outs (phone, awb) values ('9000000001', 'AWB77')");
  assert.match((await fatima.write("hello")).body.error, /said STOP/);
  assert.match((await fatima.chat()).blocked!, /said STOP/);
});

test("a guest can take over a practice order, but no customer", async (t) => {
  const { db, signIn } = await setup(t);
  const guest = await signIn();
  assert.match((await guest.takeOver()).body.error, /practice orders only/);
  assert.equal((await guest.write("hello")).status, 409);
  await db.query("update ndrs set is_demo = true");
  assert.equal((await guest.takeOver()).status, 204);
  assert.equal((await guest.write("hello")).status, 204);
  assert.equal((await guest.chat()).handler, "Guest");
  await (await signIn("Fatima")).takeOver();
  const chat = await guest.chat();
  assert.equal(chat.handler, "The desk"); // our own people's names are not for guests
  assert.ok(!JSON.stringify(chat).includes("Fatima"));
});

test("the desk books a day: one write by a person, a confirmation in the customer's language, and the agent is back", async (t) => {
  const { tms, db, signIn, say, last } = await setup(t, { customer: { name: "Sunita Joshi", phone: "9000000001", preferred_language: "hi" } });
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  assert.deepEqual((await fatima.chat()).times[0], { date: "2026-12-25", slots: ["afternoon", "evening"] }); // it is 10 AM
  for (const wrong of [{ date: "2026-12-27", slot: "morning" }, { date: "2026-12-25", slot: "morning" }, { date: "2026-12-26", slot: "night" }]) {
    assert.equal((await fatima.agree({ kind: "time", ...wrong })).status, 409);
  }
  assert.equal((await fatima.agree({ kind: "time", date: "2026-12-26", slot: "evening" })).status, 204);
  assert.deepEqual(tms.saved, [{ awb: "AWB1", action: "reattempt", body: { date: "2026-12-26", slot: "evening" } }]);
  assert.equal((await db.query<{ actor: string }>("select actor from tms_writes")).rows[0]?.actor, "human");
  assert.match((await last()).text, /शनिवार 26 दिसंबर/);

  const chat = await fatima.chat();
  assert.deepEqual([chat.status, chat.handler], ["rescued", null]);
  assert.deepEqual(chat.events.slice(-2).map(({ type, actor }) => [type, actor]), [["REATTEMPT_SCHEDULED", "human"], ["GIVEN_BACK", "human"]]);
  assert.equal((await say("सुबह कर दो"))?.length, 1); // the agent knows about the booking and can change it
});

test("a lost TMS answer and a second click still book once", async (t) => {
  const { tms, signIn } = await setup(t);
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  tms.failures = ["lost"];
  const booking = { kind: "time", date: "2026-12-26", slot: "evening" };
  await Promise.all([fatima.agree(booking), fatima.agree(booking)]);
  assert.equal(tms.saved.length, 1);
});

test("the desk corrects an address, after the pincode check, and stays in the chat", async (t) => {
  const { tms, signIn, last } = await setup(t);
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  const address = { kind: "address", line1: "Flat 12, MG Road", landmark: "City Mall", pincode: "560001" };
  assert.match((await fatima.agree({ ...address, pincode: "5600" })).body.error, /6 digits/);
  assert.match((await fatima.agree({ ...address, pincode: "999999" })).body.error, /do not deliver/);
  assert.match((await fatima.agree({ ...address, landmark: " " })).body.error, /landmark/);
  assert.equal((await fatima.agree(address)).status, 204);
  assert.deepEqual(tms.saved.map(({ action }) => action), ["address"]);
  assert.match((await last()).text, /address is saved.*Which day/s); // the courier only comes back with a day
  assert.equal((await fatima.chat()).status, "with_desk");
});

test("online payment and a return go to the TMS as well", async (t) => {
  const { tms, signIn } = await setup(t);
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  assert.equal((await fatima.agree({ kind: "pay_online" })).status, 204);
  assert.match((await fatima.agree({ kind: "pay_online" })).body.error, /already/); // a second one would send a second payment link
  assert.equal((await fatima.agree({ kind: "send_back" })).status, 204);
  assert.deepEqual(tms.saved.map(({ action }) => action), ["payment-mode", "rto"]);
  assert.equal((await fatima.chat()).status, "returned");
  assert.equal((await fatima.agree({ kind: "nonsense" })).status, 409);
});

test("a promise of a discount needs a second look", async (t) => {
  const { signIn, last } = await setup(t);
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  for (const text of ["I give you 10% off", "we refund you", "डिलीवरी मुफ़्त है"]) {
    const { status, body } = await fatima.write(text);
    assert.deepEqual([status, body.can_insist], [409, true], text);
  }
  assert.equal((await fatima.write("We cannot give discounts", { is_sure: true })).status, 204);
  assert.equal((await last()).text, "We cannot give discounts");
});

test("a message sent twice by a bad connection arrives once", async (t) => {
  const { db, signIn } = await setup(t);
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  const client_id = randomUUID();
  await fatima.write("hello", { client_id });
  await fatima.write("hello", { client_id });
  assert.equal((await db.query("select from messages where sender = 'human'")).rows.length, 1);
});

test("given back, the agent answers what the customer wrote in the meantime", async (t) => {
  const { signIn, say, last } = await setup(t);
  await say("I want to talk to a person");
  const fatima = await signIn("Fatima");
  assert.equal((await fatima.chat()).status, "needs_person");
  await fatima.takeOver();
  await say("tomorrow evening");
  await fatima.giveBack();
  assert.match((await last()).text, /Saturday 26 December, evening[\s\S]*Reply YES/);
  assert.equal((await fatima.chat()).status, "working");
});

test("given back and then silent: the agent sends its one reminder, and after that the desk gets it again", async (t) => {
  const { services, signIn } = await setup(t);
  const fatima = await signIn("Fatima");
  await fatima.takeOver();
  await fatima.write("Which day suits you?");
  let time = new Date("2026-12-25T11:30:00+05:30");
  services.now = () => time;
  assert.equal(await sendReminders(services), 0); // not while a person is answering
  await fatima.giveBack();
  assert.equal(await sendReminders(services), 1);
  time = new Date("2026-12-25T13:00:00+05:30");
  assert.equal(await handSilentToOps(services), 1);
  assert.equal((await fatima.chat()).handover, "no_reply");
});
