# Dellivery NDR Rescue

An agent that saves failed cash-on-delivery orders over a WhatsApp-style chat.

When a delivery fails (an NDR, non-delivery report), the agent messages the customer in their
language, fixes the problem (new slot, corrected address, switch to prepaid), and writes the result
back to Dellivery's transport system (TMS). The ops desk can watch every conversation and take over.

**Live:** https://dellivery-ndr-rescue-xemw.onrender.com/healthz

**Status:** in progress. See [docs/build-log.md](docs/build-log.md) for what is built so far.

## Try it as a customer

Open the live link. Tick why the delivery failed and a language, then chat with the agent. Each card makes a
practice order in the Dellivery sandbox, so everything after that is real: the agent, the rules, and the
write-back to the TMS.

## Look at it as the ops desk

Open `/desk` and choose "Look around as a guest". Guests see every chat, without phone numbers and addresses, and can take over practice orders.
The desk itself signs in with `DESK_PASSWORD`. A practice chat has a link to its own page on the desk.

"Numbers" shows how many orders were rescued, how fast, and what one rescue would cost at list prices. Our automated
tests are counted too, so choose "Customers" under "Orders" to leave them out.

## Test hooks

Set `EVAL_HOOKS=true` to switch them on.

| Call | Body | Answer |
|---|---|---|
| `POST /api/eval/conversations` | `{"awb", "tms_api_key"}` | `{"conversation_id", "messages": [{"text"}]}` |
| `POST /api/eval/conversations/{id}/messages` | `{"text"}` | `{"messages": [{"text"}]}` after any TMS write is done |

`messages` is empty when the agent should stay silent, for example after STOP.

## Run it locally

Needs Node 24 or newer.

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:3000/healthz
npm test
npm run typecheck
```

## Measure the agent

```
npm run eval              # all sets, with AI when keys are set
npm run eval -- --rules   # without AI, takes seconds
npm run eval -- --show    # also prints every chat that went wrong
```

It plays customers through the full conversation on a fake TMS and checks what was written. The client's 300 samples are private, so without `pack/` it only plays the messages in `eval/`. Results are in [docs/build-log.md](docs/build-log.md), step 23.
