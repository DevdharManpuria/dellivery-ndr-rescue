# Dellivery NDR Rescue

An agent that saves failed cash-on-delivery orders over a WhatsApp-style chat.

When a delivery fails (an NDR, non-delivery report), the agent messages the customer in their
language, fixes the problem (new slot, corrected address, switch to prepaid), and writes the result
back to Dellivery's transport system (TMS). The ops desk can watch every conversation and take over.

**Live:** https://dellivery-ndr-rescue-xemw.onrender.com/healthz

**Status:** in progress. See [docs/build-log.md](docs/build-log.md) for what is built so far.

## Run it locally

Needs Node 24 or newer.

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:3000/healthz
npm test
npm run typecheck
```
