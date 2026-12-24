import { createApp } from "./app.ts";
import { every } from "./background.ts";
import { connect, migrate } from "./db.ts";
import { pollNdrs, webhookPath } from "./ndr-feed.ts";
import { logError } from "./pii.ts";
import { TmsClient } from "./tms/client.ts";
import { resumePendingWrites } from "./tms/write-back.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Copy .env.example to .env and fill it in.`);
  return value;
}

const apiKey = required("TMS_API_KEY");
const tms = new TmsClient({ baseUrl: required("TMS_BASE_URL"), apiKey });
const db = connect(required("DATABASE_URL"));
const applied = await migrate(db);
console.log(applied.length ? `Database updated: ${applied.join(", ")}` : "Database is up to date");

every(30_000, "Resuming TMS writes", () => resumePendingWrites(db, tms));
// One full read takes about 2 minutes, because polling may use only 20 calls a minute.
every(5 * 60_000, "Polling", () => pollNdrs(db, tms));

// The host tells us which port to use; 3000 is for local runs.
const port = Number(process.env.PORT ?? 3000);

createApp({ db, tms, webhookPath: webhookPath(apiKey) }).listen(port, (error) => {
  if (error) throw error;
  console.log(`Listening on port ${port}`);

  // Render sets this address. On a laptop it is missing, and the TMS could not reach us anyway.
  const publicUrl = process.env.RENDER_EXTERNAL_URL;
  if (publicUrl) {
    tms.registerWebhook(publicUrl + webhookPath(apiKey)).then(
      () => console.log("Webhook registered"),
      (error) => logError("Webhook not registered, polling only", error),
    );
  }
});
