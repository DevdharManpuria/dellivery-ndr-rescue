# TMS sandbox: how it really behaves

The official docs are one short page. These are results from calling the sandbox with our own key on
24 Dec 2026. **Rule for us** is what our code must do because of each finding.

## Reading

| Finding | Rule for us |
|---|---|
| Feed returns `data`, `page`, `per_page`, `total`, `next_page`. `per_page` is capped at 50. | 2,000 events = 40 calls, more than one minute of our limit. Poll in the background. |
| An event leaves `status=open` once it is closed, so later pages shift while we read. | One pass can miss events. Poll repeatedly and ignore ones we already have (`ndr_id`). |
| `?awb=` for an unknown shipment gives 200 with an empty list. `/shipments/{awb}` gives 404. | Treat an empty list as "not found". |
| Pincode check returns `valid` and `serviceable`, but no city. Letters give 404. | Check for 6 digits ourselves first, then require `serviceable: true`. |

## Writing

| Finding | Rule for us |
|---|---|
| Same `Idempotency-Key` again: 200, header `idempotent-replay: true`, nothing written twice. | Retry a write with the **same** key. |
| The key is **not** tied to the shipment or the body. Reusing it on another shipment returns the *first* shipment's result with 200, and the second is never updated. | Put the AWB, action and decision number in the key. Check the `awb` in the response. |
| No key: the same re-attempt is recorded twice. | Never write without a key. |
| A 422 error is not stored under the key. | Fixing the input and retrying is safe. |
| A second re-attempt with a new key replaces the slot, but both stay in the timeline. | Confirm with the customer before writing, so there is one write per decision. |

## What each write does

| Write | Shipment status | NDR | Rule for us |
|---|---|---|---|
| `reattempt` | `REATTEMPT_SCHEDULED` | closed | This is what completes a rescue. |
| `address` | stays `NDR` | stays open | **Also schedule a re-attempt**, or the courier never goes back. |
| `payment-mode` | stays `NDR`, mode is `PREPAID_PENDING` | stays open | **Also schedule a re-attempt.** Every new key sends another payment link. |
| `rto` | `RTO_CONFIRMED` | not checked | A later re-attempt silently overwrites it, so confirm first. |
| `opt-out` | stays `NDR`, `opted_out: true` | stays open | Never message an open NDR just because it is open. |

## Validation

| Finding | Rule for us |
|---|---|
| Dates outside today to +3 days: `BAD_DATE`. Sunday: `SUNDAY`. | Check first and offer a valid day instead. |
| A re-attempt for **this morning was accepted at 2 PM**. | Block slots that have already passed. The TMS will not. |
| Address needs `line1`. `landmark` and `city` are optional; a missing city keeps the old one. | Ask for the landmark ourselves. |
| Bad pincode: `BAD_PINCODE`. Unserved: `NOT_SERVICEABLE`. | Ask again for the pincode only. |

## After a booking

- A closed NDR is still found with `?awb=`.
- Changing the address or payment mode afterwards keeps the booked date and slot.

## Opt-out

- It applies to **one shipment**. Another order with the same phone number is not opted out.
  **Rule:** keep our own opt-out list by phone, so STOP covers the customer.
- Both test NDRs we made with `POST /v1/sandbox/ndr` had the **same phone number**.
  **Rule:** the phone list applies to our own outreach only. In the test hooks, use the shipment's own
  `opted_out` flag, or one STOP test would silence every test after it.
- After opt-out, a re-attempt is refused with 409 `OPTED_OUT`.
  **Rule:** finish any confirmed write before sending the opt-out.

## Limits

- 30 calls a minute per key. Extra calls get 429 with `Retry-After` (we saw 36 and 38 seconds).
- **Rule:** customer write-backs go ahead of background polling.

## Failures

- One random 500 in about 100 calls. The same request worked on retry.
- We tagged 24 writes and compared them with the timeline: all 24 succeeded and were saved.
- **Not reproduced:** a write that is saved but whose response is lost. The brief says the automated
  tests do this, so our own tests must simulate it.
- **Rule:** after a 5xx, timeout or dropped connection, assume the write *may* have happened. Retry with
  the same key, then read the shipment back if still unsure.
