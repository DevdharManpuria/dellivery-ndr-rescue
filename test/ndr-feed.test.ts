import assert from "node:assert/strict";
import { test } from "node:test";
import { pollNdrs, saveNdrs } from "../src/ndr-feed.ts";
import { getTimeline } from "../src/timeline.ts";
import { makeNdr } from "./fake-tms.ts";
import { startApp, testDb } from "./helpers.ts";

test("polling twice stores each NDR once, with one timeline event", async (t) => {
  const { db, tms, client } = await startApp(t);
  tms.ndrs = Array.from({ length: 60 }, (_, i) => makeNdr(i));
  assert.equal(await pollNdrs(db, client), 60);

  tms.ndrs.push(makeNdr(60)); // one new failure since the last round
  assert.equal(await pollNdrs(db, client), 1);

  const [event, ...rest] = await getTimeline(db, "AWB1");
  assert.equal(event?.type, "DELIVERY_FAILED");
  assert.equal(event?.at.toISOString(), "2026-12-24T05:00:00.000Z"); // when it failed, not when we heard of it
  assert.equal(rest.length, 0);
});

test("the webhook and polling can deliver the same NDR", async () => {
  const db = await testDb();
  const results = await Promise.all([saveNdrs(db, [makeNdr(1)]), saveNdrs(db, [makeNdr(1)])]);
  assert.deepEqual(results.sort(), [0, 1]);
});

for (const [name, wrap] of [
  ["at the top", (awb: string) => ({ awb })],
  ["one level down", (awb: string) => ({ event: "ndr.created", data: { awb } })],
] as const) {
  test(`the webhook finds the shipment number ${name}`, async (t) => {
    const { db, tms, url, webhookPath } = await startApp(t);
    tms.ndrs = [makeNdr(1)];
    const post = (path: string) =>
      fetch(url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(wrap("AWB1")) });

    assert.equal((await post("/api/webhooks/tms/guessed")).status, 404);
    assert.equal((await post(webhookPath)).status, 202);
    // Saved, and the customer is contacted at once.
    await waitFor(async () => (await getTimeline(db, "AWB1")).at(-1)?.type === "CUSTOMER_CONTACTED");
  });
}

test("a made-up NDR sent to the webhook is ignored", async (t) => {
  const { db, tms, url, webhookPath } = await startApp(t);
  const fake = { awb: "AWB666", customer: { name: "Nobody", phone: "9999999999" } };
  await fetch(url + webhookPath, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fake) });
  await waitFor(async () => tms.calls.length === 1); // we asked the TMS, and it does not know this one
  const { rows } = await db.query("select 1 from ndrs");
  assert.equal(rows.length, 0);
});

async function waitFor(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.fail("did not happen within a second");
}
