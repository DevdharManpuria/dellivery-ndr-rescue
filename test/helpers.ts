import { after } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { type Db, migrate } from "../src/db.ts";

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

export async function addNdr(db: Db, ndrId: string, awb: string): Promise<void> {
  await db.query(
    `insert into ndrs (ndr_id, awb, brand, reason_code, attempt_no, attempted_at, payment_mode,
       cod_amount, customer_name, customer_phone, address, items)
     values ($1, $2, 'Test Brand', 'ADDRESS_ISSUE', 1, now(), 'COD', 499, 'Test Person', '9000000000', '{}', '[]')`,
    [ndrId, awb],
  );
}
