import express from "express";
import { loadConversation, receiveMessage, type Services, toMemory, toOrder } from "./agent/conversation.ts";
import { quickReplies } from "./agent/flow.ts";
import type { Language } from "./agent/language.ts";
import { replies } from "./agent/replies/index.ts";
import { isoTime } from "./db.ts";
import { DEMO_REASONS, startDemo, TRY_SAYING } from "./demo.ts";
import { fail, isText, isUuid } from "./http.ts";
import { TmsUnavailable } from "./tms/client.ts";

// What the customer's chat page uses. There is no login: the long random id in the link is the key,
// just as only the owner of a phone sees their WhatsApp.
export function chatApi(services: Services) {
  const router = express.Router();

  router.post("/demo", async (req, res) => {
    const { reason, language } = (req.body ?? {}) as Record<string, unknown>;
    const chosen = DEMO_REASONS.find((name) => name === reason);
    if (!chosen || !isLanguage(language)) return fail(res, 400, "Choose what went wrong and a language.");
    try {
      const id = await startDemo(services, chosen, language);
      if (!id) return fail(res, 429, "Many people are trying this right now. Wait a minute, then try again.");
      res.status(201).json({ id });
    } catch (error) {
      if (error instanceof TmsUnavailable) return fail(res, 503, "The delivery system is not answering. Try again in a minute.");
      throw error;
    }
  });

  // `after` is the last message the page already has, so it only gets what is new.
  router.get("/chat/:id", async (req, res) => {
    const chat = isUuid(req.params.id) ? await readChat(services, req.params.id, toId(req.query.after)) : undefined;
    if (!chat) return fail(res, 404, "Unknown chat");
    res.json(chat);
  });

  router.post("/chat/:id/messages", async (req, res) => {
    const { text, client_id: clientId } = (req.body ?? {}) as Record<string, unknown>;
    if (!isText(text) || !isUuid(clientId)) return fail(res, 400, "Send text and client_id");
    const answers = isUuid(req.params.id) ? await receiveMessage(services, req.params.id, text, clientId) : undefined;
    if (!answers) return fail(res, 404, "Unknown chat");
    res.json(await readChat(services, req.params.id, toId(req.query.after)));
  });

  return router;
}

export interface ChatView {
  brand: string;
  language: Language;
  messages: { id: number; sender: "customer" | "agent" | "human"; text: string; at: string; client_id: string | null }[];
  buttons: string[];
  // Only for practice orders. A real customer knows their own order, and a link can be forwarded.
  demo?: { name: string; item: string; amount: number; address: string; desk: string; tries: { label: string; text: string }[] };
}

async function readChat({ db, now = () => new Date() }: Services, id: string, after: number): Promise<ChatView | undefined> {
  const row = await loadConversation(db, id);
  if (!row) return undefined;
  const { rows: messages } = await db.query<ChatView["messages"][number]>(
    `select id::int, sender, text, client_id, ${isoTime("created_at")} as at
     from messages where conversation_id = $1 and id > $2 order by id`,
    [id, after],
  );
  const order = toOrder(row);
  const { line1, city, pincode } = row.address;
  return {
    brand: row.brand,
    language: row.language,
    messages,
    buttons: row.handled_by === "agent" ? quickReplies(toMemory(row), now()) : [],
    ...(row.is_demo && {
      demo: { name: row.customer_name, item: order.items, amount: order.amount, address: `${line1}, ${city} ${pincode}`, desk: `/desk/${row.ndr_id}-${row.round}`, tries: TRY_SAYING[row.language] },
    }),
  };
}

const isLanguage = (value: unknown): value is Language => typeof value === "string" && Object.hasOwn(replies, value);
const toId = (value: unknown) => (/^\d{1,9}$/.test(String(value)) ? Number(value) : 0);
