# Dellivery NDR Rescue

An agent that saves failed cash-on-delivery orders over a WhatsApp-style chat.

When a delivery fails (an NDR, non-delivery report), the agent writes to the customer in English, Hinglish, Hindi or Tamil.
It fixes the problem (a new day, a corrected address, online payment, or a return) and saves the result in Dellivery's
transport system (TMS). The ops desk watches every chat, can take over, and sees what a rescue costs.

**Live:** https://dellivery-ndr-rescue-xemw.onrender.com

| | |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How it works, why, what happens when things fail, and where to find each requirement |
| [docs/discovery.md](docs/discovery.md) | Users, today's process, metrics, scope and risks |
| [docs/tms-api-notes.md](docs/tms-api-notes.md) | How the TMS sandbox really behaves |
| [docs/build-log.md](docs/build-log.md) | What was built in each step, and what went wrong on the way |

## Try it

**As a customer:** open the [start page](https://dellivery-ndr-rescue-xemw.onrender.com), tick why the delivery failed and a
language, then chat. Try "kal shaam", a Sunday, "10% discount do" or STOP. Each card uses a practice order in the TMS sandbox,
so the agent, the rules and the write-back are real.

**As the ops desk:** open [/desk](https://dellivery-ndr-rescue-xemw.onrender.com/desk) and choose "Look around as a guest".
Guests see every chat without phone numbers and addresses, and can take over practice orders. Tip: open a practice chat and
the same chat on the desk next to each other. The chat page has a link to it.

**As the head of operations:** open [/numbers](https://dellivery-ndr-rescue-xemw.onrender.com/numbers). Our automated tests are
counted too, so choose "Customers" under "Orders" to leave them out.

## Test hooks

Switched on with `EVAL_HOOKS=true`. They run the same code as a real chat.

| Call | Body | Answer |
|---|---|---|
| `POST /api/eval/conversations` | `{"awb", "tms_api_key"}` | `{"conversation_id", "messages": [{"text"}]}` |
| `POST /api/eval/conversations/{id}/messages` | `{"text"}` | `{"messages": [{"text"}]}` after any TMS write is done |

`messages` is empty when the agent should stay silent, for example after STOP.

## Run it locally

Needs Node 24 and a Postgres database (a free Supabase project works).

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:3000
npm test               # needs no database and no keys
npm run typecheck
```

There is no build step: Node runs the TypeScript files directly. The database tables are made at the first start.

## Measure the agent

```bash
npm run eval              # all sets, with AI when keys are set
npm run eval -- --rules   # without AI, takes seconds
npm run eval -- --show    # also prints every chat that went wrong
```

It plays customers through the full conversation on a fake TMS and checks what was written. On messages it had never seen, the
agent was right in 91% of the chats. The client's 300 samples are private, so without `pack/` it only plays the messages in
`eval/`. All results are in the [build log](docs/build-log.md), entry 23.

## What is next

1. Final delivery data from Dellivery, to measure what counts: fewer returns, not only more bookings.
2. A real WhatsApp Business account instead of the web chat.
3. A native speaker checks the Hindi and Tamil sentences.
4. A voice call for customers who never reply.
