import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type Priority, RateLimiter } from "../src/tms/limiter.ts";

// A fake clock, so a minute passes instantly.
function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const limiter = new RateLimiter(30, 10);
  const sent: Priority[] = [];
  const send = (priority: Priority, times: number) => {
    for (let i = 0; i < times; i++) void limiter.wait(priority).then(() => sent.push(priority));
  };
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await new Promise((done) => setImmediate(done));
  };
  return { limiter, sent, send, pass };
}

test("sends 30 calls, and the rest only after a minute", async (t) => {
  const { sent, send, pass } = setup(t);
  send("customer", 35);
  await pass(59_000);
  assert.equal(sent.length, 30);
  await pass(2_000);
  assert.equal(sent.length, 35);
});

test("background work leaves 10 calls free for customers", async (t) => {
  const { sent, send, pass } = setup(t);
  send("background", 40);
  await pass(1);
  assert.equal(sent.length, 20);
  send("customer", 10);
  await pass(1);
  assert.equal(sent.filter((priority) => priority === "customer").length, 10);
});

test("a waiting customer goes ahead of waiting background work", async (t) => {
  const { sent, send, pass } = setup(t);
  send("customer", 30);
  await pass(1);
  send("background", 5);
  send("customer", 1);
  await pass(61_000);
  assert.equal(sent[30], "customer");
});

test("a pause holds back every call", async (t) => {
  const { limiter, sent, send, pass } = setup(t);
  limiter.pause(5_000);
  send("customer", 1);
  await pass(4_000);
  assert.equal(sent.length, 0);
  await pass(1_000);
  assert.equal(sent.length, 1);
});
