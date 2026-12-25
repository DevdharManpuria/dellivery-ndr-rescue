import express from "express";
import type { Db } from "../db.ts";
import { fail, isText } from "../http.ts";
import { findConversation, type DeskConversation, type DeskList, isView, listConversations } from "./conversations.ts";
import { COOKIE, type Sessions, type Viewer } from "./session.ts";

export interface DeskPage extends DeskList {
  viewer: Viewer;
}

const MAX_ROWS = 500;

// What the ops console uses. Everything after sign-in needs the cookie.
export function deskApi(db: Db, sessions: Sessions) {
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

  router.get("/conversations/:ref", async (req, res) => {
    const conversation = await findConversation(db, res.locals.viewer as Viewer, req.params.ref);
    if (!conversation) return fail(res, 404, "Unknown conversation");
    res.json(conversation satisfies DeskConversation);
  });

  return router;
}
