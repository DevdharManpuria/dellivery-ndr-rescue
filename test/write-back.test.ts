import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { getTimeline } from "../src/timeline.ts";
import { resumePendingWrites, type Slot, type Write, writeBack } from "../src/tms/write-back.ts";
import type { Failure } from "./fake-tms.ts";
import { addConversation, startServices } from "./helpers.ts";

const slot = (slot: Slot, date = "2026-12-25"): Write => ({ action: "reattempt", body: { date, slot } });
const rto: Write = { action: "rto", body: { reason: "Not ordered" } };

async function setup(t: TestContext) {
  const { tms, db, services: { accounts }, services } = await startServices(t);
  const { id } = await addConversation(services, 1);
  await db.query("delete from events"); // only what happens from here on
  const events = async () => (await getTimeline(db, "AWB1")).map((event) => event.type);
  const bookings = () => tms.saved.map((write) => write.body.slot ?? write.action);
  return { tms, db, accounts, events, bookings, write: (write: Write) => writeBack(db, accounts.own, { awb: "AWB1", conversationId: id }, write) };
}

test("a lost answer does not book twice", async (t) => {
  const { tms, write, bookings, events } = await setup(t);
  tms.failures = ["lost", "500", "lost"];
  assert.deepEqual(await write(slot("evening")), { status: "saved" });
  assert.equal(tms.calls.length, 4);
  assert.deepEqual(bookings(), ["evening"]);
  assert.deepEqual(await events(), ["REATTEMPT_SCHEDULED"]);
});

test("a double tap books once and shows once in the timeline", async (t) => {
  const { write, bookings, events } = await setup(t);
  await Promise.all([write(slot("evening")), write(slot("evening"))]);
  assert.deepEqual(bookings(), ["evening"]);
  assert.deepEqual(await events(), ["REATTEMPT_SCHEDULED"]);
});

test("changing your mind works, even back to the first choice", async (t) => {
  const { write, bookings } = await setup(t);
  for (const choice of ["evening", "morning", "evening"] as const) await write(slot(choice));
  assert.deepEqual(bookings(), ["evening", "morning", "evening"]);
});

test("the same slot can be booked again after a return was asked for", async (t) => {
  const { write, bookings } = await setup(t);
  for (const choice of [slot("evening"), rto, slot("evening")]) await write(choice);
  assert.deepEqual(bookings(), ["evening", "rto", "evening"]);
});

for (const failure of ["500", "lost"] satisfies Failure[]) {
  test(`a long outage (${failure}) is finished later, and booked once`, async (t) => {
    const { tms, db, accounts, write, bookings, events } = await setup(t);
    tms.failures = Array(5).fill(failure);
    assert.deepEqual(await write(slot("evening")), { status: "pending" });
    assert.deepEqual(await events(), []);

    await resumePendingWrites(db, accounts);
    await resumePendingWrites(db, accounts);
    assert.deepEqual(bookings(), ["evening"]);
    assert.deepEqual(await events(), ["REATTEMPT_SCHEDULED"]);
  });
}

test("an old waiting choice is never sent after a newer one", async (t) => {
  const { tms, db, accounts, write, bookings } = await setup(t);
  tms.failures = Array(5).fill("500");
  await write(slot("evening"));
  await write(slot("morning"));
  await resumePendingWrites(db, accounts);
  assert.deepEqual(bookings(), ["morning"]);
});

test("a refusal from the TMS is reported and recorded", async (t) => {
  const { write, bookings, events } = await setup(t);
  assert.deepEqual(await write(slot("morning", "2026-12-27")), { status: "rejected", code: "SUNDAY" });
  assert.deepEqual(bookings(), []);
  assert.deepEqual(await events(), ["TMS_REJECTED"]);
});

test("the timeline keeps the pincode but not the full address", async (t) => {
  const { db, write } = await setup(t);
  await write({ action: "address", body: { line1: "Flat 1, Test House", landmark: "Test Park", pincode: "411021" } });
  assert.deepEqual((await getTimeline(db, "AWB1"))[0]?.detail, { pincode: "411021" });
});

test("a key that belongs to another shipment is an error, not a success", async (t) => {
  const { accounts: { own: client } } = await setup(t);
  await client.write("AWB1", "rto", { reason: "x" }, "same-key");
  await assert.rejects(client.write("AWB2", "rto", { reason: "x" }, "same-key"), /already used for AWB1/);
});
