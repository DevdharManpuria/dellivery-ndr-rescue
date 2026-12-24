import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { after, type TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createApp } from "../src/app.ts";
import { type Db, migrate } from "../src/db.ts";
import { saveNdrs, webhookPath } from "../src/ndr-feed.ts";
import { TmsClient } from "../src/tms/client.ts";
import { FakeTms, makeNdr } from "./fake-tms.ts";

// A real Postgres engine that lives in memory. Starting it is slow, so each test file starts one
// and wipes it clean before every test.
const lite = new PGlite();
after(() => lite.close());

export async function emptyDb(): Promise<Db> {
  await lite.exec("drop schema public cascade; create schema public;");
  return {
    query: <Row>(sql: string, params?: unknown[]) => lite.query<Row>(sql, params),
    exec: (sql) => lite.exec(sql),
  };
}

export async function testDb(): Promise<Db> {
  const db = await emptyDb();
  await migrate(db);
  return db;
}

export async function addNdr(db: Db, n: number): Promise<number> {
  return saveNdrs(db, [makeNdr(n)]);
}

// The whole app on a free port, connected to a fake TMS and a clean database.
export async function startApp(t: TestContext) {
  const tms = new FakeTms();
  const client = new TmsClient({ baseUrl: await tms.start(), apiKey: "test", backoffMs: 1, timeoutMs: 200 });
  const db = await testDb();
  const path = webhookPath("test");
  const server = createApp({ db, tms: client, webhookPath: path }).listen(0);
  await once(server, "listening");
  t.after(() => {
    server.close();
    tms.stop();
  });
  return { db, tms, client, url: `http://localhost:${(server.address() as AddressInfo).port}`, webhookPath: path };
}
