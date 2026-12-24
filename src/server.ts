import { createApp } from "./app.ts";
import { every } from "./background.ts";
import { connect, migrate } from "./db.ts";
import { TmsClient } from "./tms/client.ts";
import { resumePendingWrites } from "./tms/write-back.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Copy .env.example to .env and fill it in.`);
  return value;
}

const tms = new TmsClient({ baseUrl: required("TMS_BASE_URL"), apiKey: required("TMS_API_KEY") });
const db = connect(required("DATABASE_URL"));
const applied = await migrate(db);
console.log(applied.length ? `Database updated: ${applied.join(", ")}` : "Database is up to date");

every(30_000, "Resuming TMS writes", () => resumePendingWrites(db, tms));

// The host tells us which port to use; 3000 is for local runs.
const port = Number(process.env.PORT ?? 3000);

createApp().listen(port, (error) => {
  if (error) throw error;
  console.log(`Listening on port ${port}`);
});
