import express from "express";
import type { Services } from "../agent/conversation.ts";
import { fail, isText, isUuid } from "../http.ts";
import { TmsUnavailable } from "../tms/client.ts";
import { findConversation, type DeskConversation, type DeskList, isView, listConversations } from "./conversations.ts";
import { countNumbers, type Numbers } from "./numbers.ts";
import { COOKIE, type Sessions, type Viewer } from "./session.ts";
import { type Agreement, giveBack, Refused, saveAgreement, sendAsDesk, takeOver } from "./takeover.ts";

export interface DeskPage extends DeskList {
  viewer: Viewer;
}

export interface NumbersPage extends Numbers {
  viewer: Viewer;
}

const MAX_ROWS = 500;

// What the ops console uses. Everything after sign-in needs the cookie.
export function deskApi(services: Services, sessions: Sessions) {
  const { db, now = () => new Date() } = services;
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store"); // customer data must not stay behind on a shared computer
    next();
  });

  router.post("/session", async (req, res) => {
    const { name, password, guest } = (req.body ?? {}) as Record<string, unknown>;
    if (guest === true) return void res.cookie(...sessions.cookie({ name: "Guest", role: "guest" })).sendStatus(204);
    if (!isText(name) || !isText(password)) return fail(res, 400, "Enter your name and the password.");
    if (!sessions.isPassword(password)) {
      await new Promise((done) => setTimeout(done, 1_000)); // slows down guessing
      return fail(res, 401, "This password is not right.");
    }
    res.cookie(...sessions.cookie({ name: name.trim().slice(0, 40), role: "desk" })).sendStatus(204);
  });

  router.delete("/session", (_req, res) => {
    res.clearCookie(COOKIE, { secure: true, path: "/" }).sendStatus(204);
  });

  router.use((req, res, next) => {
    const viewer = sessions.viewer(req.headers.cookie);
    if (!viewer) return fail(res, 401, "Sign in first.");
    res.locals.viewer = viewer;
    next();
  });

  router.get("/conversations", async (req, res) => {
    const viewer = res.locals.viewer as Viewer;
    const text = (name: string) => (typeof req.query[name] === "string" ? req.query[name].trim() : "");
    const view = text("view");
    const list = await listConversations(db, viewer, {
      view: isView(view) ? view : "all",
      search: text("search"),
      source: text("source"),
      reason: text("reason"),
      language: text("language"),
      limit: Math.min(Number(text("limit")) || 50, MAX_ROWS),
    });
    res.json({ viewer, ...list } satisfies DeskPage);
  });

  router.get("/numbers", async (req, res) => {
    const numbers = await countNumbers(db, typeof req.query.source === "string" ? req.query.source : "");
    res.json({ viewer: res.locals.viewer as Viewer, ...numbers } satisfies NumbersPage);
  });

  router.get("/conversations/:ref", async (req, res) => {
    const conversation = await findConversation(db, res.locals.viewer as Viewer, req.params.ref, now());
    if (!conversation) return fail(res, 404, "Unknown conversation");
    res.json(conversation satisfies DeskConversation);
  });

  // The steps of a takeover. Each one gives false when the conversation does not exist.
  type Step = (viewer: Viewer, ref: string, body: Record<string, unknown>) => Promise<boolean>;
  const steps: Record<string, Step> = {
    "take-over": (viewer, ref) => takeOver(services, viewer, ref),
    "give-back": (viewer, ref) => giveBack(services, viewer, ref),
    messages: async (viewer, ref, { text, client_id: clientId, is_sure: isSure }) => {
      if (!isText(text) || !isUuid(clientId)) throw new Refused("Write a message first.");
      return sendAsDesk(services, viewer, ref, text, clientId, isSure === true);
    },
    agreement: async (viewer, ref, body) => {
      if (!["time", "address", "pay_online", "send_back"].includes(String(body.kind))) throw new Refused("Choose what you agreed.");
      return saveAgreement(services, viewer, ref, body as Agreement);
    },
  };
  for (const [name, step] of Object.entries(steps)) {
    router.post(`/conversations/:ref/${name}`, async (req, res) => {
      try {
        const isDone = await step(res.locals.viewer as Viewer, req.params.ref!, (req.body ?? {}) as Record<string, unknown>);
        if (!isDone) return fail(res, 404, "Unknown conversation");
        res.sendStatus(204);
      } catch (error) {
        if (error instanceof Refused) return void res.status(409).json({ error: error.message, can_insist: error.canInsist });
        if (error instanceof TmsUnavailable) return fail(res, 503, "The TMS is not answering. Try again in a minute.");
        throw error;
      }
    });
  }

  return router;
}
