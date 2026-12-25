import express from "express";
import type { Services } from "./agent/conversation.ts";
import { chatApi } from "./chat-api.ts";
import { deskApi } from "./desk/api.ts";
import type { Sessions } from "./desk/session.ts";
import { evalHooks } from "./eval-hooks.ts";
import { onError } from "./http.ts";
import { contactNewCustomers } from "./agent/follow-up.ts";
import { receiveNdr } from "./ndr-feed.ts";
import { pages, safeHeaders } from "./pages.ts";
import { logError } from "./pii.ts";

interface Parts {
  services: Services;
  sessions: Sessions;
  webhookPath: string;
  hasEvalHooks?: boolean;
}

// Builds the web app without starting it, so tests can run it on their own port.
export function createApp({ services, sessions, webhookPath, hasEvalHooks = false }: Parts) {
  const app = express();
  app.disable("x-powered-by");
  app.use(safeHeaders);
  app.use(express.json());

  // The host calls this to check the service is alive. The version shows which commit is live.
  const version = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? "local";
  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok", version });
  });

  // Answer at once and do the work after. If the work fails, polling picks the NDR up later.
  app.post(webhookPath, (req, res) => {
    res.sendStatus(202);
    receiveNdr(services.db, services.accounts.own, req.body)
      .then(() => contactNewCustomers(services))
      .catch((error) => logError("Webhook failed", error));
  });

  if (hasEvalHooks) app.use("/api/eval", evalHooks(services));
  app.use("/api/desk", deskApi(services.db, sessions));
  app.use("/api", chatApi(services));
  app.use(pages());
  app.use(onError);

  return app;
}
