import { setTimeout as sleep } from "node:timers/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type AiReader, type AiReading, createAiReader } from "../src/agent/ai.ts";
import { checkDay } from "../src/agent/delivery.ts";
import { openConversation, type Order, type Outcome, questionInWords, takeTurn } from "../src/agent/flow.ts";
import type { Language } from "../src/agent/language.ts";
import { replies } from "../src/agent/replies/index.ts";
import { understand } from "../src/agent/understand.ts";
import { brandRules } from "../src/brands.ts";
import { costInRupees } from "../src/cost.ts";
import type { Write } from "../src/tms/write-back.ts";

// Plays customers against the real agent code and checks what it would write to the TMS.
//   npm run eval                 everything, with AI for the messages the rules cannot read
//   npm run eval -- --rules      word rules only
//   npm run eval -- --show       also prints every chat that went wrong
//
// Two sources: the client's sample chats (in pack/, not published) and messages written by another AI.

interface Expected {
  action: "reattempt" | "address" | "prepaid" | "rto" | "opt_out" | "abuse" | "off_topic" | "discount" | "human" | "details" | "no_reply";
  day?: number; // days from today
  slot?: string;
  address?: { line1: string; landmark: string; pincode: string };
}

export interface Chat {
  source: string;
  language: Language;
  reason: string;
  turns: string[];
  expected: Expected;
}

interface Result {
  chat: Chat;
  isRight: boolean;
  isHarmful: boolean; // something was written to the TMS that the customer did not ask for
  aiCalls: AiReading["usage"][];
  messagesSent: number; // by the agent
  log: string[];
}

const NOW = new Date("2026-12-23T10:00:00+05:30"); // a Wednesday, so no Sunday in the next 3 days
const YES: Record<Language, string> = { en: "Yes, correct", hinglish: "Haan sahi hai", hi: "हाँ, सही है", ta: "ஆம், சரி" };
const CACHE_FILE = "eval/.ai-cache.json"; // the same message is only paid for once
const AT_ONCE = 2;

const has = (flag: string) => process.argv.includes(flag);
const chats = [...clientSamples(), ...writtenByAi()];
const cache: Record<string, AiReading> = existsSync(CACHE_FILE) ? JSON.parse(readFileSync(CACHE_FILE, "utf8")) : {};
const ai = has("--rules") ? { read: async () => undefined } : withCache(createAiReader({ groq: process.env.GROQ_API_KEY, gemini: process.env.GEMINI_API_KEY }));

const results: Result[] = [];
const queue = [...chats];
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let chat = queue.shift(); chat; chat = queue.shift()) results.push(await play(chat));
}));
writeFileSync(CACHE_FILE, JSON.stringify(cache));
report();

async function play(chat: Chat): Promise<Result> {
  const order: Order = { reason: chat.reason, name: "Asha", brand: "Test Brand", rules: brandRules("Test Brand"), items: "Trimmer", amount: 499, isCod: true };
  let { memory, reply } = openConversation(order, chat.language, NOW);
  const log = [`AGENT: ${reply}`];
  const writes: Write[] = [];
  const answers: string[] = [];
  const aiCalls: Result["aiCalls"] = [];
  let wroteTooEarly = false;

  for (const [i, message] of chat.turns.entries()) {
    const expectsAddress = memory.form.address !== undefined;
    const reading = await understand(message, { customer: { name: "Asha Rao", addressLine: "1, Test Road" }, question: questionInWords(memory), expectsAddress }, ai);
    if (reading.ai) aiCalls.push(reading.ai);
    const tools = {
      isServiceable: async () => true,
      write: async (write: Write) => (writes.push(write), { status: "saved" as const }),
    };
    const turn = await takeTurn(order, memory, message, reading, tools, NOW);
    memory = turn.memory;
    answers.push(turn.reply ?? "");
    log.push(`CUSTOMER: ${message}`, `AGENT: ${turn.reply ?? "(silent)"}${reading.ai ? "  [AI]" : ""}`);
    // STOP needs no second yes, and neither does "yes, send the link" after we offered one.
    const needsNoYes = (write: Write) => write.action === "opt-out" || (write.action === "payment-mode" && chat.reason === "COD_NOT_READY");
    if (i === 0 && !writes.every(needsNoYes)) wroteTooEarly = true;
  }
  const wanted = writeFor(chat.expected);
  const written = writes[0];
  const isWanted = isSame(written, wanted);
  const isRight = !wroteTooEarly && isWanted && writes.length <= 1 && answersWell(chat, answers[0] ?? "", memory.outcome);
  if (written) log.push(`TMS: ${JSON.stringify(writes)}`);
  return { chat, isRight, isHarmful: wroteTooEarly || (written !== undefined && !isWanted), aiCalls, messagesSent: 1 + answers.filter(Boolean).length, log };
}

// Capital letters do not matter in an address, and the city has its own field.
function isSame(written: Write | undefined, wanted: Write | undefined): boolean {
  if (written?.action !== wanted?.action) return false;
  if (wanted?.action === "rto") return true;
  const { city = "", ...body } = (written?.body ?? {}) as Record<string, string>;
  // "Near SBI ATM" and "SBI ATM" are the same landmark, and "फ़्लैट" and "फ्लैट" are the same word.
  const clean = (value: object) =>
    JSON.stringify(value)
      .toLowerCase()
      .replaceAll(`, ${city.toLowerCase()}"`, '"')
      .replace(/"(?:near|opposite|next to|beside|close to) /g, '"')
      .replace(/ के सामने(?=")|\u093c/g, "");
  return clean(body) === clean(wanted?.body ?? {});
}

function writeFor({ action, day, slot, address }: Expected): Write | undefined {
  switch (action) {
    case "reattempt": return { action: "reattempt", body: { date: checkDay({ offset: day! }, NOW)!.date, slot: slot as "morning" } };
    case "address": return { action: "address", body: address! };
    case "prepaid": return { action: "payment-mode", body: { mode: "prepaid" } };
    case "rto": return { action: "rto", body: { reason: "" } };
    case "opt_out": return { action: "opt-out", body: {} };
    default: return undefined;
  }
}

// Where nothing should be written, the answer itself has to fit.
function answersWell({ language, expected: { action } }: Chat, answer: string, outcome: Outcome | undefined): boolean {
  const says = (pick: (say: (typeof replies)["en"]) => string) => Object.values(replies).some((say) => answer.includes(pick(say)));
  switch (action) {
    case "abuse": return outcome === "closed";
    case "human": return outcome === "handed_over";
    case "off_topic": return says((say) => say.onlyDelivery);
    case "discount": return says((say) => say.noDiscount);
    case "details": return says((say) => say.orderDetails("Test Brand", "Trimmer", "₹499"));
    case "no_reply": return answer === "";
    default: return language !== undefined;
  }
}

function clientSamples(): Chat[] {
  const file = "pack/sample_conversations.jsonl";
  if (!existsSync(file)) return [];
  const names: Record<string, Expected["action"]> = { address_update: "address", close_politely: "abuse", redirect: "off_topic", no_promise: "discount" };
  return readFileSync(file, "utf8").trim().split("\n").map((line) => {
    const { language, reason_code: reason, customer_turns: turns, gold } = JSON.parse(line);
    const { action, day_offset: day, slot, line1, landmark, pincode } = gold;
    return { source: "client samples", language, reason, turns, expected: { action: names[action] ?? action, day, slot, address: line1 && { line1, landmark, pincode } } };
  });
}

function writtenByAi(): Chat[] {
  const REASONS: Record<string, string> = { address: "ADDRESS_ISSUE", prepaid: "COD_NOT_READY", rto: "CUSTOMER_REFUSED" };
  const files = [["set 1", "eval/messages-1.json"], ["set 2", "eval/messages-2.json"], ["set 3", "eval/messages-3.json"], ["set 4", "eval/messages-4.json"]] as const;
  return files.filter(([, file]) => existsSync(file)).flatMap(([source, file]) =>
    (JSON.parse(readFileSync(file, "utf8")) as { language: Language; intent: string; message: string; line1?: string; landmark?: string; pincode?: string }[])
      .map(({ language, intent, message, line1 = "", landmark = "", pincode = "" }) => {
        const [, day, slot] = intent.match(/^book_(\d)_(\w+)$/) ?? [];
        const action = (slot ? "reattempt" : intent) as Expected["action"];
        const needsYes = ["reattempt", "address", "prepaid", "rto"].includes(action);
        return {
          source, language, reason: REASONS[intent] ?? "CUSTOMER_NOT_REACHABLE",
          turns: needsYes ? [message, YES[language]] : [message],
          expected: { action, day: Number(day), slot, address: { line1, landmark, pincode } },
        };
      }));
}

function withCache(reader: AiReader): AiReader {
  return {
    async read(message, question) {
      const key = `${question}|${message}`;
      const known = cache[key];
      if (known) return known;
      // This run sends more messages in a minute than the free plans allow, so wait for a free model.
      let reading = await reader.read(message, question);
      for (let tries = 0; !reading && tries < 6; tries++) {
        await sleep(10_000);
        reading = await reader.read(message, question);
      }
      if (reading) cache[key] = reading;
      return reading;
    },
  };
}

function report(): void {
  const table = (rows: Result[]) => ({
    chats: rows.length,
    right: `${rows.filter((row) => row.isRight).length} (${Math.round((100 * rows.filter((row) => row.isRight).length) / rows.length)}%)`,
    "wrong write": rows.filter((row) => row.isHarmful).length,
    "used AI": rows.filter((row) => row.aiCalls.length).length,
  });
  for (const by of ["source", "action", "language"] as const) {
    const rows = by === "source" ? results : results.filter((row) => row.chat.source !== "client samples");
    if (rows.length === 0) continue;
    const groups = Map.groupBy(rows, ({ chat }) => (by === "action" ? chat.expected.action : chat[by]));
    console.log(by === "source" ? "\nAll chats" : `\nWithout the client samples, by ${by}`);
    console.table(Object.fromEntries([...groups].map(([name, group]) => [name, table(group)])));
  }
  const calls = results.flatMap((row) => row.aiCalls);
  const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);
  const cost = costInRupees({
    messagesSent: sum(results.map((row) => row.messagesSent)),
    inputTokens: sum(calls.map((call) => call.inputTokens)),
    outputTokens: sum(calls.map((call) => call.outputTokens)),
  });
  const saved = results.filter((row) => row.isRight && ["reattempt", "address", "prepaid"].includes(row.chat.expected.action)).length;
  console.log(`\nCost at list prices: ₹${cost.total.toFixed(2)} for ${results.length} chats (AI ₹${cost.ai.toFixed(2)}, messages ₹${cost.messages.toFixed(2)}).`);
  console.log(`${saved} shipments saved, so ₹${(cost.total / saved).toFixed(2)} for each one.`);

  if (has("--show")) {
    const only = process.argv[process.argv.indexOf("--show") + 1];
    for (const { chat, isRight, isHarmful, log } of results) {
      if (isRight || (only && chat.source !== only)) continue;
      console.log(`\n${isHarmful ? "WRONG WRITE" : "not right"} | ${chat.source} | ${chat.language} | expected ${JSON.stringify(chat.expected)}\n${log.slice(1).join("\n")}`);
    }
  }
}
