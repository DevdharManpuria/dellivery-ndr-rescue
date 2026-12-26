import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { type ChatView } from "../src/chat-api.ts";
import { TRY_SAYING } from "../src/demo.ts";
import { quickReplies } from "../src/agent/flow.ts";
import type { Language } from "../src/agent/language.ts";
import { startConversation } from "../src/agent/conversation.ts";
import { brandRules } from "../src/brands.ts";
import { openConversation, takeTurn } from "../src/agent/flow.ts";
import { readWithRules } from "../src/agent/rules.ts";
import { saveNdrs } from "../src/ndr-feed.ts";
import { makeNdr } from "./fake-tms.ts";
import { addConversation, startApp } from "./helpers.ts";

async function setup(t: TestContext) {
  const app = await startApp(t);
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(`${app.url}/api${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
    return { status: res.status, body: (await res.json()) as ChatView & { id: string; error?: string } };
  };
  const say = (id: string, text: string, { after = 0, client_id = randomUUID() as string } = {}) => call(`/chat/${id}/messages?after=${after}`, { text, client_id });
  return { ...app, call, say };
}

const LANGUAGES = Object.keys(TRY_SAYING) as Language[];

test("a visitor starts a practice order and books a new delivery by tapping buttons only", async (t) => {
  const { tms, call, say } = await setup(t);
  const { status, body: { id } } = await call("/demo", { reason: "CUSTOMER_NOT_REACHABLE", language: "en" });
  assert.equal(status, 201);

  let chat = (await call(`/chat/${id}`)).body;
  assert.deepEqual(chat.messages.map((message) => message.sender), ["agent"]);
  assert.equal(chat.demo?.name, "Asha Rao");
  for (const button of ["Saturday 26 December", "evening", "Yes"]) {
    assert.ok(chat.buttons.includes(button), `${button} is offered`);
    chat = (await say(id, button)).body;
  }
  assert.deepEqual(chat.buttons, []);
  assert.deepEqual(tms.saved.map(({ body }) => body), [{ date: "2026-12-26", slot: "evening" }]);
});

test("the agent understands its own buttons and stays in the same language", async () => {
  const now = new Date("2026-12-25T10:00:00+05:30");
  const tools = { isServiceable: async () => true, write: async () => ({ status: "saved" as const }) };
  for (const language of LANGUAGES) {
    for (const [reason, taps] of [["CUSTOMER_NOT_REACHABLE", [1, 2, 0]], ["COD_NOT_READY", [1, 0, 1, 0]], ["CUSTOMER_REFUSED", [1, 0]]] as const) {
      const order = { reason, name: "Asha", brand: "boAt", rules: brandRules("boAt"), items: "Trimmer", amount: 499, isCod: true };
      let { memory } = openConversation(order, language, now);
      for (const tap of taps) {
        const button = quickReplies(memory, now)[tap]!;
        ({ memory } = await takeTurn(order, memory, button, readWithRules(button), tools, now));
        assert.equal(memory.stuck, 0, `${language}: "${button}"`);
        assert.equal(memory.language, language, `${language}: "${button}"`);
      }
      assert.equal(memory.outcome, reason === "CUSTOMER_REFUSED" ? "returned" : "rescheduled", `${language} ${reason}`);
    }
  }
});

test("every example on the page is understood without AI", () => {
  const wanted = { "Pay online instead": "wants_prepaid", "Ask for a discount": "asks_discount", "Refuse the order": "refuses_order", "Stop the messages": "stop" };
  for (const language of LANGUAGES) {
    for (const { label, text } of TRY_SAYING[language]) {
      const reading = readWithRules(text);
      if (label === "Pick a day") assert.deepEqual([reading.day, reading.slot], [{ offset: 1 }, "evening"], text);
      else if (label === "Correct the address") assert.ok(reading.address?.line1 && reading.address.landmark && reading.address.pincode, text);
      else assert.ok(reading.signals.includes(wanted[label as keyof typeof wanted] as never), text);
    }
  }
});

test("a message sent twice is answered once", async (t) => {
  const { db, services, call, say } = await setup(t);
  const { id } = await addConversation(services, 1);
  const client_id = randomUUID();
  await say(id, "tomorrow evening", { client_id });
  await say(id, "tomorrow evening", { client_id });
  assert.equal((await call(`/chat/${id}`)).body.messages.length, 3); // hello, the message, one answer

  // The server stopped after saving the message, so nobody answered. Then the second try must get an answer.
  const lost = randomUUID();
  await db.query("insert into messages (conversation_id, sender, text, client_id) values ($1, 'customer', 'yes', $2)", [id, lost]);
  assert.match((await say(id, "yes", { client_id: lost })).body.messages.at(-1)!.text, /booked/);
});

test("the page only gets messages it does not have yet", async (t) => {
  const { services, call, say } = await setup(t);
  const { id } = await addConversation(services, 1);
  const [hello] = (await call(`/chat/${id}`)).body.messages;
  assert.deepEqual((await say(id, "tomorrow", { after: hello!.id })).body.messages.map(({ sender }) => sender), ["customer", "agent"]);
});

test("a real customer's page shows no address, and a wrong link shows nothing", async (t) => {
  const { services, call, say } = await setup(t);
  const { id } = await addConversation(services, 1);
  assert.ok(!JSON.stringify((await call(`/chat/${id}`)).body).includes("Test Road"));
  assert.equal((await call(`/chat/${randomUUID()}`)).status, 404);
  assert.equal((await call("/chat/1")).status, 404);
  assert.equal((await say(randomUUID(), "hi")).status, 404);
  assert.equal((await say(id, "  ")).status, 400);
  assert.equal((await call("/demo", { reason: "NOPE", language: "en" })).status, 400);
});

test("STOP in a practice order does not block the next one, although they share a phone number", async (t) => {
  const { db, call, say } = await setup(t);
  const first = (await call("/demo", { reason: "ADDRESS_ISSUE", language: "ta" })).body.id;
  await say(first, "STOP");
  assert.deepEqual((await db.query("select phone from opt_outs")).rows, []);
  const second = (await call("/demo", { reason: "ADDRESS_ISSUE", language: "ta" })).body.id;
  assert.equal((await call(`/chat/${second}`)).body.messages.length, 1);
});

test("when the TMS cannot make a test order, the visitor gets an old one that nobody was contacted about", async (t) => {
  const { db, tms, call, say, services } = await setup(t);
  const old = { attempted_at: "2026-12-20T05:00:00.000Z", reason_code: "COD_NOT_READY" };
  tms.ndrs = [makeNdr(1, { reason_code: "COD_NOT_READY" }), makeNdr(2, old), makeNdr(3, { ...old, reason_code: "ADDRESS_ISSUE" }), makeNdr(4, old)];
  await saveNdrs(db, tms.ndrs);
  await startConversation(services, "NDR4"); // this customer already has a chat
  const broken = () => (tms.failures = Array(5).fill("500"));

  broken();
  const { status, body: { id } } = await call("/demo", { reason: "COD_NOT_READY", language: "hinglish" });
  assert.equal(status, 201);
  const { rows } = await db.query("select ndr_id, preferred_language from ndrs where is_demo");
  assert.deepEqual(rows, [{ ndr_id: "NDR2", preferred_language: "hinglish" }]);
  await say(id, "haan");
  assert.deepEqual(tms.saved.map(({ awb, action }) => [awb, action]), [["AWB2", "payment-mode"]]);

  broken(); // no other order fits, so we say that it does not work
  assert.equal((await call("/demo", { reason: "COD_NOT_READY", language: "en" })).status, 503);
});

test("only a few practice orders a minute, so the TMS has room for real customers", async (t) => {
  const { call } = await setup(t);
  const statuses = [];
  for (let i = 0; i < 7; i++) statuses.push((await call("/demo", { reason: "ADDRESS_ISSUE", language: "en" })).status);
  assert.equal(statuses.at(-1), 429);
});
