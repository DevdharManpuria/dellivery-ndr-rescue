import express from "express";
import { receiveMessage, type Services, startConversation } from "./agent/conversation.ts";
import { fail, isText, isUuid } from "./http.ts";
import { saveNdrs } from "./ndr-feed.ts";
import { TmsRejected, TmsUnavailable } from "./tms/client.ts";

// The two endpoints for the automated tests. They use the same code as real conversations;
// only the way in is different. Switched on with EVAL_HOOKS=true.
export function evalHooks(services: Services) {
  const { db, accounts } = services;
  const router = express.Router();

  router.post("/conversations", async (req, res) => {
    const { awb, tms_api_key: apiKey } = (req.body ?? {}) as Record<string, unknown>;
    if (!isText(awb) || !isText(apiKey)) return fail(res, 400, "Send awb and tms_api_key");
    const { id: accountId, tms } = accounts.forKey(apiKey.trim());
    try {
      const [ndr, shipment] = await Promise.all([tms.findNdr(awb.trim()), tms.getShipment(awb.trim())]);
      if (!ndr) return fail(res, 404, "This shipment has no NDR");
      if (accountId) await accounts.remember(accountId, apiKey.trim());
      await saveNdrs(db, [ndr], accountId);
      // Test shipments share one phone number, so only this shipment's own opt-out counts here.
      const { id, messages } = await startConversation(services, ndr.ndr_id, { isOptedOut: shipment.opted_out, canRestart: true });
      res.json({ conversation_id: id, messages: toJson(messages) });
    } catch (error) {
      if (error instanceof TmsRejected && error.status === 401) {
        if (accountId) accounts.forget(accountId);
        return fail(res, 401, "The TMS does not accept this key");
      }
      if (error instanceof TmsRejected && error.status === 404) return fail(res, 404, "Unknown shipment");
      if (error instanceof TmsUnavailable) return fail(res, 503, "The TMS is not answering, try again");
      throw error;
    }
  });

  router.post("/conversations/:id/messages", async (req, res) => {
    const text = (req.body as Record<string, unknown> | undefined)?.text;
    if (!isText(text)) return fail(res, 400, "Send text");
    const messages = isUuid(req.params.id) ? await receiveMessage(services, req.params.id, text) : undefined;
    if (!messages) return fail(res, 404, "Unknown conversation");
    res.json({ messages: toJson(messages) });
  });

  return router;
}

const toJson = (messages: string[]) => messages.map((text) => ({ text }));
