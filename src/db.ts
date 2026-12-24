import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

// The small part of a database the app uses. The tests plug in an in-memory Postgres instead.
export interface Db {
  query<Row>(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
  exec(sql: string): Promise<unknown>; // several statements at once, all or nothing
}

export function connect(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  // Without this, a dropped idle connection would crash the whole app.
  pool.on("error", (error) => console.error("Idle database connection lost:", error.message));
  return {
    query: async <Row>(sql: string, params?: unknown[]) => {
      const result = await pool.query(sql, params);
      return { rows: result.rows as Row[] };
    },
    exec: (sql) => pool.query(sql),
  };
}

const MIGRATIONS = new URL("../migrations/", import.meta.url);

// Runs each file in migrations/ once, in name order, and remembers which ones have run.
export async function migrate(db: Db): Promise<string[]> {
  await db.exec("create table if not exists schema_migrations (name text primary key)");
  const { rows } = await db.query<{ name: string }>("select name from schema_migrations");
  const done = new Set(rows.map((row) => row.name));

  const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort();
  const pending = files.filter((name) => !done.has(name));
  for (const name of pending) {
    const sql = await readFile(new URL(name, MIGRATIONS), "utf8");
    // Same transaction: a file that fails halfway leaves nothing behind and is not marked as done.
    await db.exec(`begin;\n${sql}\ninsert into schema_migrations values ('${name}');\ncommit;`);
  }
  return pending;
}
