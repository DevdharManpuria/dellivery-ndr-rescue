import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { after, type TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { AiReader } from "../src/agent/ai.ts";
import { type Services, startConversation } from "../src/agent/conversation.ts";
import { createApp } from "../src/app.ts";
import { type Db, migrate } from "../src/db.ts";
import { Sessions } from "../src/desk/session.ts";
import { saveNdrs, webhookPath } from "../src/ndr-feed.ts";
import { TmsAccounts } from "../src/tms/accounts.ts";
import { TmsClient } from "../src/tms/client.ts";
import { FakeTms, makeNdr } from "./fake-tms.ts";

// A real Postgres engine that lives in memory. Starting it is slow, so all test files run in one process
// and share this one. Every test wipes it clean first.
const lite = new PGlite();
after(() => lite.close());
const db: Db = {
  query: <Row>(sql: string, params?: unknown[]) => lite.query<Row>(sql, params),
  exec: (sql) => lite.exec(sql),
};
let wipe = ""; // empties every table. Known once the tables exist, and quicker than making them again

export async function emptyDb(): Promise<Db> {
  wipe = "";
  await db.exec("drop schema public cascade; create schema public;");
  return db;
}

export async function testDb(): Promise<Db> {
  if (wipe) {
    await db.exec(wipe);
    return db;
  }
  await migrate(await emptyDb());
  const { rows } = await db.query<{ tables: string }>("select string_agg(tablename, ', ') as tables from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'");
  wipe = `truncate ${rows[0]!.tables} restart identity`;
  return db;
}

export async function addNdr(db: Db, n: number): Promise<number> {
  return saveNdrs(db, [makeNdr(n)]);
}

const noAi: AiReader = { read: async () => undefined };

// Everything a conversation needs, connected to a fake TMS. The clock says Friday 25 December 2026, 10 AM.
export async function startServices(t: TestContext, ai = noAi) {
  const tms = new FakeTms();
  const baseUrl = await tms.start();
  t.after(() => tms.stop());
  const db = await testDb();
  const newAccounts = () => new TmsAccounts(db, "test", (apiKey) => new TmsClient({ baseUrl, apiKey, backoffMs: 1, timeoutMs: 200 }));
  const services: Services = { db, accounts: newAccounts(), ai, now: () => new Date("2026-12-25T10:00:00+05:30") };
  return { tms, db, services, newAccounts };
}

export async function addConversation(services: Services, n: number, changes = {}) {
  await saveNdrs(services.db, [makeNdr(n, changes)]);
  return startConversation(services, `NDR${n}`);
}

// The whole app on a free port, connected to a fake TMS and a clean database.
export async function startApp(t: TestContext) {
  const { tms, db, services } = await startServices(t);
  const path = webhookPath("test");
  const server = createApp({ services, sessions: new Sessions("test", "correct horse"), webhookPath: path, hasEvalHooks: true }).listen(0);
  await once(server, "listening");
  t.after(() => server.close());
  return { db, tms, services, client: services.accounts.own, url: `http://localhost:${(server.address() as AddressInfo).port}`, webhookPath: path };
}
