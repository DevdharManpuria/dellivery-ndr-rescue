import assert from "node:assert/strict";
import { test } from "node:test";
import { migrate } from "../src/db.ts";
import { addEvent, getTimeline } from "../src/timeline.ts";
import { addNdr, emptyDb, testDb } from "./helpers.ts";

test("migrations run once and are skipped on the next start", async () => {
  const db = await emptyDb();
  assert.ok((await migrate(db)).includes("001_core.sql"));
  assert.deepEqual(await migrate(db), []);
});

test("the same NDR cannot be stored twice", async () => {
  const db = await testDb();
  await addNdr(db, "NDR1", "AWB1");
  await assert.rejects(addNdr(db, "NDR1", "AWB1"), /duplicate key/);
});

test("an NDR gets only one conversation", async () => {
  const db = await testDb();
  await addNdr(db, "NDR1", "AWB1");
  const start = () => db.query("insert into conversations (ndr_id, language, state) values ('NDR1', 'en', 'new')");
  await start();
  await assert.rejects(start(), /duplicate key/);
});

test("the timeline shows one shipment's events, oldest first", async () => {
  const db = await testDb();
  await addEvent(db, "AWB1", { type: "MESSAGE_SENT", actor: "agent" });
  await addEvent(db, "AWB1", { type: "DELIVERY_FAILED", actor: "tms", at: new Date("2026-12-20T10:00:00Z"), detail: { reason: "ADDRESS_ISSUE" } });
  await addEvent(db, "AWB2", { type: "MESSAGE_SENT", actor: "agent" });

  const timeline = await getTimeline(db, "AWB1");
  assert.deepEqual(timeline.map((event) => event.type), ["DELIVERY_FAILED", "MESSAGE_SENT"]);
  assert.deepEqual(timeline[0]?.detail, { reason: "ADDRESS_ISSUE" });
});
