import { createHmac } from "node:crypto";
import type { Db } from "./db.ts";
import type { Ndr, TmsClient } from "./tms/client.ts";

// Saves the NDRs we do not have yet, each with its first timeline event. Returns how many were new.
export async function saveNdrs(db: Db, ndrs: Ndr[], accountId: string | null = null): Promise<number> {
  const { rows } = await db.query(
    `with incoming as (
       select * from jsonb_to_recordset($1::jsonb) as n (
         ndr_id text, awb text, brand text, reason_code text, courier_remark text, attempt_no int,
         attempted_at timestamptz, payment_mode text, cod_amount int, customer jsonb, address jsonb, items jsonb)
     ), added as (
       insert into ndrs (ndr_id, awb, brand, reason_code, courier_remark, attempt_no, attempted_at,
                         payment_mode, cod_amount, customer_name, customer_phone, preferred_language, address, items, account_id)
       select ndr_id, awb, brand, reason_code, courier_remark, attempt_no, attempted_at, payment_mode, cod_amount,
              customer->>'name', customer->>'phone', customer->>'preferred_language', address, items, $2
       from incoming
       on conflict (ndr_id) do nothing
       returning ndr_id, awb, reason_code, attempted_at
     ), logged as (
       insert into events (awb, type, actor, detail, at)
       select awb, 'DELIVERY_FAILED', 'tms', jsonb_build_object('reason', reason_code), attempted_at from added
     )
     select ndr_id from added`,
    [JSON.stringify(ndrs), accountId],
  );
  return rows.length;
}

// Reads the whole feed. Slow but complete: it catches whatever the webhook missed.
export async function pollNdrs(db: Db, tms: TmsClient): Promise<number> {
  let added = 0;
  for await (const page of tms.openNdrPages()) added += await saveNdrs(db, page);
  if (added > 0) console.log(`Polling found ${added} new NDRs`);
  return added;
}

// The webhook only tells us where to look. We read the NDR from the TMS ourselves, because anyone
// could send us a made-up one.
export async function receiveNdr(db: Db, tms: TmsClient, payload: unknown): Promise<number> {
  const awb = findAwb(payload);
  if (!awb) {
    console.error("Webhook without a shipment number");
    return 0;
  }
  const ndr = await tms.findNdr(awb);
  return ndr ? saveNdrs(db, [ndr]) : 0;
}

// The TMS docs do not describe the payload, so accept the number at the top or one level down.
function findAwb(payload: unknown): string | undefined {
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
  if (!isObject(payload)) return undefined;
  for (const part of [payload, ...Object.values(payload)]) {
    if (isObject(part) && typeof part.awb === "string") return part.awb;
  }
  return undefined;
}

// A secret address for the webhook, made from the API key so there is no extra secret to manage.
export function webhookPath(apiKey: string): string {
  return `/api/webhooks/tms/${createHmac("sha256", apiKey).update("webhook").digest("hex").slice(0, 32)}`;
}
