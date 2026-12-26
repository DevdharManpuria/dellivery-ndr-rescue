import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { receiveMessage, startConversation } from "../src/agent/conversation.ts";
import type { DeskPage } from "../src/desk/api.ts";
import type { DeskConversation } from "../src/desk/conversations.ts";
import { Sessions } from "../src/desk/session.ts";
import { saveNdrs } from "../src/ndr-feed.ts";
import { makeNdr } from "./fake-tms.ts";
import { addConversation, startApp } from "./helpers.ts";

const FATIMA = { name: "Fatima", password: "correct horse" };

async function setup(t: TestContext) {
  const app = await startApp(t);
  const signIn = async (body: object) => {
    const res = await fetch(`${app.url}/api/desk/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
    const get = async <T>(path: string) => {
      const answer = await fetch(`${app.url}/api/desk${path}`, { headers: { cookie } });
      return { status: answer.status, body: (await answer.json()) as T };
    };
    return {
      status: res.status, cookie, get,
      list: async (query = "") => (await get<DeskPage>(`/conversations${query}`)).body,
      open: async (ref: string) => (await get<DeskConversation>(`/conversations/${ref}`)).body,
    };
  };
  return { ...app, signIn };
}

test("only people with the password or guests get in", async (t) => {
  const { signIn } = await setup(t);
  assert.equal((await signIn({ name: "Fatima", password: "wrong password" })).status, 401);
  assert.equal((await signIn({ name: " ", password: "correct horse" })).status, 400);
  const nobody = await signIn({});
  assert.equal((await nobody.get("/conversations")).status, 401);
  assert.equal((await nobody.get("/conversations/NDR1-1")).status, 401);
  assert.deepEqual((await (await signIn(FATIMA)).list()).viewer, { name: "Fatima", role: "desk" });
  assert.deepEqual((await (await signIn({ guest: true })).list()).viewer, { name: "Guest", role: "guest" });
});

test("a cookie that is changed, too old, or from before a new password does not work", () => {
  const sessions = new Sessions("secret", "correct horse");
  const [name, value] = sessions.cookie({ name: "Guest", role: "guest" }, 0);
  const read = (cookie: string, now = 1, by = sessions) => by.viewer(`theme=dark; ${name}=${cookie}; other=1`, now);
  assert.deepEqual(read(value), { name: "Guest", role: "guest" });
  assert.equal(read(value, 13 * 3_600_000), undefined);
  assert.equal(read(value, 1, new Sessions("secret", "another password")), undefined);
  const forged = Buffer.from(JSON.stringify({ name: "Guest", role: "desk", until: 1e15 })).toString("base64url");
  assert.equal(read(`${forged}.${value.split(".")[1]}`), undefined);
});

test("without a good password in the settings, nobody can sign in with one", () => {
  assert.equal(new Sessions("secret").isPassword(""), false);
  assert.equal(new Sessions("secret", "short").isPassword("short"), false);
});

test("the list sorts every conversation into one view, and people who wait for an answer come first", async (t) => {
  const { services, db, signIn } = await setup(t);
  const says: string[][] = [["tomorrow evening", "yes"], ["STOP"], ["useless idiots"], ["I want to talk to a person"], []];
  for (const [i, texts] of says.entries()) {
    const { id } = await addConversation(services, i + 1);
    for (const text of texts) await receiveMessage(services, id, text);
  }
  const silent = await addConversation(services, 6);
  await db.query("update conversations set outcome = 'handed_over' where id = $1", [silent.id]);
  await db.query(`insert into events (awb, type, actor, detail) values ('AWB6', 'HANDED_TO_OPS', 'agent', '{"reason":"no_reply"}')`);

  const { list } = await signIn(FATIMA);
  const all = await list();
  assert.deepEqual(all.counts, { needs_person: 2, with_desk: 0, working: 1, rescued: 1, not_rescued: 2, all: 6 });
  assert.equal(all.rows.length, 6);
  const { rows } = await list("?view=needs_person");
  assert.deepEqual(rows.map(({ ref, handover, said }) => [ref, handover, said]), [["NDR4-1", "asked_for_a_person", "I want to talk to a person"], ["NDR6-1", "no_reply", null]]);
  assert.deepEqual((await list("?view=not_rescued")).rows.map(({ status }) => status).sort(), ["closed", "opted_out"]);
});

test("a booking the TMS does not have yet is not a rescue", async (t) => {
  const { services, tms, signIn } = await setup(t);
  const { id } = await addConversation(services, 1);
  await receiveMessage(services, id, "tomorrow evening");
  tms.failures = Array(5).fill("500");
  await receiveMessage(services, id, "yes");
  const { list, open } = await signIn(FATIMA);
  assert.equal((await list()).rows[0]?.status, "working");
  assert.deepEqual((await open("NDR1-1")).waiting, [{ action: "reattempt", body: { date: "2026-12-26", slot: "evening" } }]);
});

test("filters and search work together", async (t) => {
  const { services, db, signIn } = await setup(t);
  await addConversation(services, 1, { brand: "boAt" });
  await addConversation(services, 2, { reason_code: "ADDRESS_ISSUE", customer: { name: "Kavya Sharma", phone: "9167021521", preferred_language: "hi" } });
  await db.query("insert into tms_accounts values ('theirs', 'x')");
  await saveNdrs(db, [makeNdr(3)], "theirs");
  await startConversation(services, "NDR3");

  const desk = await signIn(FATIMA);
  const refs = async (query: string) => (await desk.list(query)).rows.map(({ ref }) => ref);
  assert.deepEqual(await refs("?source=test"), ["NDR3-1"]);
  assert.deepEqual(await refs("?reason=ADDRESS_ISSUE&language=hi"), ["NDR2-1"]);
  assert.deepEqual(await refs("?reason=ADDRESS_ISSUE&language=en"), []);
  assert.deepEqual(await refs("?search=BOAT"), ["NDR1-1"]);
  assert.deepEqual(await refs("?search=awb2"), ["NDR2-1"]);
  assert.deepEqual(await refs("?search=91670"), ["NDR2-1"]);
  assert.deepEqual(await refs("?search=100%25"), []);
  assert.equal((await refs("?limit=2")).length, 2);
  assert.equal((await desk.list("?limit=2&source=test")).counts.all, 1);

  const guest = await signIn({ guest: true });
  assert.equal((await guest.list("?search=91670")).rows.length, 0);
  assert.equal((await guest.list("?search=sharma")).rows.length, 0);
  assert.equal((await guest.list("?search=kavya")).rows.length, 1);
});

test("the desk sees the chat, the order and the timeline with the new address", async (t) => {
  const { services, signIn } = await setup(t);
  const { id } = await addConversation(services, 1, { reason_code: "ADDRESS_ISSUE" });
  await receiveMessage(services, id, "Flat 12, Rose Apartments, MG Road, near City Mall, 560001");
  await receiveMessage(services, id, "yes");
  const { open } = await signIn(FATIMA);
  const chat = await open("NDR1-1");
  assert.equal(chat.phone, "9000000001");
  assert.equal(chat.address, "Flat 12, Rose Apartments, MG Road, City Mall, Pune 560001");
  assert.equal(chat.item, "Kurta");
  assert.deepEqual(chat.messages.map(({ sender }) => sender), ["agent", "customer", "agent", "customer", "agent"]);
  assert.deepEqual(chat.events.map(({ type }) => type), ["DELIVERY_FAILED", "CUSTOMER_CONTACTED", "ADDRESS_UPDATED"]);
});

test("nobody gets the conversation id, because it opens the customer's own chat page", async (t) => {
  const { services, signIn } = await setup(t);
  const { id } = await addConversation(services, 1);
  for (const who of [FATIMA, { guest: true }]) {
    const { list, open } = await signIn(who);
    assert.ok(!JSON.stringify([await list(), await open("NDR1-1")]).includes(id));
  }
});

test("a guest never sees a phone number, an address or a surname, in any language", async (t) => {
  const { services, signIn } = await setup(t);
  const addresses = {
    en: "I am Kavya Sharma, call 98765 43210. My address is Flat 12, Rose Apartments, MG Road, near City Mall, 560001",
    hinglish: "Address galat hai. Flat 12, Rose Apartments, MG Road, City Mall ke paas, 560001",
    hi: "पता गलत है। मकान 14, गांधी नगर, मंदिर के पास, 411021",
    ta: "முகவரி தவறு. டோர் எண் 12, நேரு நகர், பள்ளி அருகில், 625001",
  };
  const secrets = /Sharma|9167021521|98765|43210|Civil Lines|Rose Apartments|MG Road|City Mall|गांधी नगर|मंदिर|நேரு நகர்|பள்ளி/;
  for (const [i, [language, text]] of Object.entries(addresses).entries()) {
    const customer = { name: "Kavya Sharma", phone: "9167021521", preferred_language: language };
    const { id } = await addConversation(services, i + 1, { reason_code: "ADDRESS_ISSUE", customer, address: { line1: "108, Civil Lines", city: "Mumbai", pincode: "400013" } });
    await receiveMessage(services, id, text);
    const [guest, desk] = [await signIn({ guest: true }), await signIn(FATIMA)];
    const confirming = JSON.stringify([await guest.list(), await guest.open(`NDR${i + 1}-1`)]);
    assert.doesNotMatch(confirming, secrets, language);
    assert.match(confirming, /Kavya S\./);
    assert.match(JSON.stringify(await desk.open(`NDR${i + 1}-1`)), secrets);
    await receiveMessage(services, id, "yes");
    assert.doesNotMatch(JSON.stringify([await guest.list(), await guest.open(`NDR${i + 1}-1`)]), secrets, language);
  }
});

test("an unknown conversation gives a clear answer", async (t) => {
  const { signIn } = await setup(t);
  const { get } = await signIn({ guest: true });
  assert.equal((await get("/conversations/NDR9-1")).status, 404);
  assert.equal((await get("/conversations/%27%20or%201=1")).status, 404);
});
