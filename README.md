# Dellivery NDR Rescue

An agent that saves failed cash-on-delivery orders over a WhatsApp-style chat.

When a delivery fails (an NDR, non-delivery report), the agent messages the customer in their
language, fixes the problem (new slot, corrected address, switch to prepaid), and writes the result
back to Dellivery's transport system (TMS). The ops desk can watch every conversation and take over.

**Live:** https://dellivery-ndr-rescue-xemw.onrender.com/healthz

**Status:** in progress. See [docs/build-log.md](docs/build-log.md) for what is built so far.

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
