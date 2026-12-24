import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { TmsClient, TmsRejected, TmsUnavailable } from "../src/tms/client.ts";
import { FakeTms, makeNdr } from "./fake-tms.ts";

async function setup(t: TestContext) {
  const tms = new FakeTms();
  const baseUrl = await tms.start();
  t.after(() => tms.stop());
  return { tms, client: new TmsClient({ baseUrl, apiKey: "test", backoffMs: 1, timeoutMs: 200 }) };
}

test("reads every page of open NDRs", async (t) => {
  const { tms, client } = await setup(t);
  tms.ndrs = Array.from({ length: 120 }, (_, i) => makeNdr(i));

  const ids: string[] = [];
  for await (const page of client.openNdrPages()) ids.push(...page.map((ndr) => ndr.ndr_id));

  assert.equal(new Set(ids).size, 120);
  assert.equal(tms.calls.length, 3);
});

for (const failure of ["500", "drop", "broken-json", "slow"] as const) {
  test(`tries again after: ${failure}`, async (t) => {
    const { tms, client } = await setup(t);
    tms.ndrs = [makeNdr(1)];
    tms.failures = [failure, failure];

    assert.equal((await client.findNdr("AWB1"))?.ndr_id, "NDR1");
    assert.equal(tms.calls.length, 3);
  });
}

test("waits as long as the TMS asks after a 429", async (t) => {
  const { tms, client } = await setup(t);
  tms.ndrs = [makeNdr(1)];
  tms.failures = ["429"];

  const start = Date.now();
  await client.findNdr("AWB1");
  assert.ok(Date.now() - start >= 990, "should wait the full second");
});

test("gives up after 5 attempts", async (t) => {
  const { tms, client } = await setup(t);
  tms.failures = Array(10).fill("500");
  await assert.rejects(client.findNdr("AWB1"), TmsUnavailable);
  assert.equal(tms.calls.length, 5);
});

test("does not retry when the TMS says no", async (t) => {
  const { tms, client } = await setup(t);
  await assert.rejects(client.getShipment("NOPE"), (error) => error instanceof TmsRejected && error.code === "NOT_FOUND");
  assert.equal(tms.calls.length, 1);
});

test("checks pincodes, without a call when the format is wrong", async (t) => {
  const { tms, client } = await setup(t);
  assert.equal(await client.isServiceable("41102"), false);
  assert.equal(tms.calls.length, 0);
  assert.equal(await client.isServiceable("411021"), true);
  assert.equal(await client.isServiceable("999999"), false);
  await client.isServiceable("411021");
  assert.equal(tms.calls.length, 2); // the second time we remember the answer
});
