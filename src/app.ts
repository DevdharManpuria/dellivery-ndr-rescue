import express from "express";

// Builds the web app without starting it, so tests can run it on their own port.
export function createApp() {
  const app = express();
  app.use(express.json());

  // The host calls this to check the service is alive.
  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok" });
  });

  return app;
}
