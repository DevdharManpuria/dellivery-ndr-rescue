import { createApp } from "./app.ts";
import { connect, migrate } from "./db.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is missing. Copy .env.example to .env and fill it in.");

const db = connect(databaseUrl);
const applied = await migrate(db);
console.log(applied.length ? `Database updated: ${applied.join(", ")}` : "Database is up to date");

// The host tells us which port to use; 3000 is for local runs.
const port = Number(process.env.PORT ?? 3000);

createApp().listen(port, (error) => {
  if (error) throw error;
  console.log(`Listening on port ${port}`);
});
