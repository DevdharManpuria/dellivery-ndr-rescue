import express from "express";
import type { Db } from "./db.ts";
import { receiveNdr } from "./ndr-feed.ts";
import { logError } from "./pii.ts";
import type { TmsClient } from "./tms/client.ts";

interface Parts {
  db: Db;
  tms: TmsClient;
  webhookPath: string;
}

// Builds the web app without starting it, so tests can run it on their own port.
export function createApp({ db, tms, webhookPath }: Parts) {
  const app = express();
  app.use(express.json());

  // The host calls this to check the service is alive. The version shows which commit is live.
  const version = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? "local";
  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok", version });
  });

  // Answer at once and do the work after. If the work fails, polling picks the NDR up later.
  app.post(webhookPath, (req, res) => {
    res.sendStatus(202);
    receiveNdr(db, tms, req.body).catch((error) => logError("Webhook failed", error));
  });

  return app;
}
