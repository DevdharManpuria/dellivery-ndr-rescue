# Architecture

How Dellivery NDR Rescue works, why it is built this way, and where it would break first.
What we built step by step is in [docs/build-log.md](docs/build-log.md). The problem and the scope are in
[docs/discovery.md](docs/discovery.md).

## The idea in five lines

1. A delivery fails. The TMS tells us, and the agent writes to the customer in their language, at once or after a
   few minutes when the TMS forgets to tell us.
2. **Rules read the message.** An AI helps only when the rules are unsure, and it sees no personal data.
3. **Code decides, never the AI.** The customer always sees the plan and says yes before anything is saved.
4. Every change is **saved in our database first, then sent** to the TMS with a fixed key, so nothing is booked twice.
5. The ops desk sees every chat live and can take over. STOP beats everything.

## The parts

```mermaid
flowchart LR
  TMS["TMS sandbox"]
  subgraph Server["One Node server"]
    Feed["NDR feed<br/>webhook + polling"]
    Agent["Agent<br/>read, decide, reply"]
    Outbox["Write-back<br/>saved first, then sent"]
    Client["TMS client<br/>30 calls a minute, retries"]
    Desk["Desk API<br/>chats, takeover, numbers"]
  end
  DB[("Postgres")]
  AI["AI models<br/>only unclear, masked messages"]
  Chat["Customer chat page"]
  Console["Ops console"]

  TMS -->|"delivery failed"| Feed
  Feed --> DB
  Feed --> Agent
  Chat <--> Agent
  Agent -.-> AI
  Agent <--> DB
  Agent --> Outbox
  Outbox <--> DB
  Outbox --> Client
  Client --> TMS
  Console <--> Desk
  Desk <--> DB
  Desk --> Outbox
```

| Folder | Its job |
|---|---|
| `src/ndr-feed.ts` | Brings new failed deliveries in, by webhook and by polling |
| `src/agent/` | The conversation: `rules.ts` and `ai.ts` read, `flow.ts` decides, `replies/` holds every sentence |
| `src/tms/` | The only code that talks to the TMS: `limiter.ts`, `client.ts`, `write-back.ts` |
| `src/desk/` | Sign-in, the list, takeover and the numbers for the ops desk |
| `src/brands.ts` | What each brand decides: tone, languages, what the agent may do alone |
| `src/pii.ts` | Hides personal data before an AI call and in logs |
| `src/eval-hooks.ts` | The two endpoints for the automated tests. They run the same code as real chats |
| `web/` | The screens: plain HTML, CSS and a little TypeScript |
| `migrations/` | The database, one numbered SQL file per change |
| `eval/` | 954 harder test messages and the script that scores the agent |

## What happens to one message

"kal shaam ko bhej do" (send it tomorrow evening):

1. **Lock.** Messages of one chat are handled one after the other, so two quick taps cannot cross.
2. **Save it.** Every message has an id from the page. The same id twice is answered once.
3. **Read it.** The rules find: day = tomorrow, slot = evening, language = Hinglish. They are sure, so no AI.
4. **Decide.** `flow.ts` fills in a small form: day, slot, address, pay online, send back. It checks the delivery rules
   (no Sundays, at most 3 days ahead, slot not over), the pincode, and what the brand allows.
5. **Ask.** Something missing? Ask for it. Nothing missing? Show the plan and ask for a yes.
6. **"Haan".** Now `carryOut` runs. Apart from STOP, it is the only place where the agent changes something in the TMS.
7. **Write.** Decision saved, sent to the TMS, timeline updated, customer told "booked".

## The data

| Table | One row is | Worth knowing |
|---|---|---|
| `ndrs` | a failed delivery | `ndr_id` is unique, so webhook and polling cannot add it twice |
| `conversations` | a chat | One per failed delivery, enforced by the database |
| `messages` | a message | From the customer, the agent or a person |
| `events` | one step on the timeline | Rows are only added, never changed |
| `tms_writes` | a decision for the TMS | Waiting, saved, refused or replaced, with its fixed key |
| `opt_outs` | a phone number that said STOP | The TMS stores STOP per shipment, we need it per customer |
| `ai_calls` | one AI call | For the cost per rescue |
| `tms_accounts` | a TMS key of the automated tests | Stored encrypted |

## The decisions that matter

**Rules first, AI second, code decides.**
Most replies are simple: "tomorrow evening", "haan", "STOP". Rules read those for free, instantly, and the same way every
time. The AI turns an unclear message into the same small list of signals. It cannot write to the customer or to the TMS.
*Price:* the word lists in four languages need care, and odd messages score lowest.

**Every sentence is written by us.**
The agent picks from fixed sentences in English, Hinglish, Hindi and Tamil, so it cannot promise a refund. A test reads all
of them. *Price:* it sounds less lively than an AI would.

**Save first, send second (an outbox).**
A decision becomes a row with a key before the TMS hears about it. If the answer gets lost, we send the same row with the
same key, and the TMS ignores the copy. If the customer changes their mind, that is a new decision with a new key, and an
older one that is still waiting is never sent.

**Webhook and polling.**
The webhook is fast but drops events. Polling is slow (a full read takes about 2 minutes) but misses nothing. Both save
through the same function. We take only the shipment number from the webhook and read the rest from the TMS, so nobody can
send us an invented failure.

**Customers before background work.**
The TMS allows 30 calls a minute. Polling may use 20, so 10 are always free for customers.

**One server, no framework for the screens, no build step.**
Less to break and less to explain in a five-day pilot. The pages ask for news every 3 to 4 seconds instead of keeping a
connection open. *Price:* see "Where it would break first".

## When something fails

| What fails | What happens |
|---|---|
| The TMS gives a 500 or no answer | Up to 5 tries, waiting longer each time |
| The TMS saved a write, but its answer got lost | Same key again, so it is booked once |
| The TMS refuses every write for an hour (this happened on 26 December) | The customer reads "noted", not "booked". We try again every 30 seconds |
| The TMS says no later | The desk gets the chat with the reason |
| Our server restarts halfway | The decision is in the database, and the next start continues |
| The webhook drops an event | Polling finds it |
| Every AI model is out of free calls | The agent asks a simpler question. After 3 tries, the desk gets it |
| The customer's connection drops | "Not sent. Try again" sends the same id, so it counts once |
| STOP and a message from the desk in the same second | One lock decides. After STOP, the desk's message is refused |

## Safety

- **Personal data:** names, phones, emails and addresses are replaced by labels before an AI call and in logs. The answer to
  "what is your address?" never goes to an AI, because an unusual address could slip through.
- **Promises:** fixed sentences for the agent. For the desk, a warning and a second click on "discount", "refund" or "free".
- **STOP:** saved by phone in our own list first, then in the TMS. It works while the TMS is down and while a person answers.
- **Guests in the console:** phones, addresses and surnames are removed on the server, so they never reach the browser.
  Guests can take over practice orders only.
- **The chat link is the key to a chat.** It holds a random id, and the console never shows that id.
- **Secrets** are environment variables. Client files with customer data are not in this repository.

## How we know it works

- **281 automated tests**, on a real Postgres engine in memory and a fake TMS that fails on command.
- **A test for every rule that must never break:** no double booking, no message after STOP, no promise.
- **The client's 300 samples: 300 right.** They are simple, so this proves little.
- **954 harder messages,** written by other AI models. On a set the agent had never seen: **91% right on the first look**, with 7
  wrong writes in 260. That is the number to expect, not the 97% after we fixed what we found.
- **Against the real TMS:** 12 customers in 4 languages through the test hooks, then a look at what the TMS saved.

## Where it would break first

Honest limits of the pilot, and what we would do:

| Limit | Next step |
|---|---|
| Locks live in one server's memory, so there can be only one server | Locks in Postgres, then more servers |
| The desk shares one password, so a name on the timeline is not proof | Dellivery's own sign-in |
| A web chat, not WhatsApp | WhatsApp Business account. Only the way in and out changes |
| "Rescued" means booked, not delivered | Final delivery data from Dellivery |
| Hindi and Tamil sentences not checked by a native speaker | Review by Fatima's team before the first real customer |
| Slot hours, 60 minutes until the reminder, no reminders at night: our assumptions | Ask Karan, Ritu and legal |
| Free hosting and free AI plans | Paid plans. At list prices a rescue costs far less than ₹10 |

## Every requirement, and where to see it

| | Requirement | Code | Tests | Live |
|---|---|---|---|---|
| M1 | Discovery note | [docs/discovery.md](docs/discovery.md) | | |
| M2 | Retries, limits, pages, no double booking | `src/tms/` | `tms-client`, `limiter`, `write-back` | |
| M3 | Conversation, confirmation, one reminder, polite end | `src/agent/` | `flow`, `rules`, `follow-up`, `delivery`, `address` | `/` |
| M4 | Write-back and timeline | `src/tms/write-back.ts`, `src/timeline.ts` | `write-back`, `conversation` | `/desk`, "What happened" |
| M5 | Console, filters, takeover | `src/desk/`, `web/desk.ts` | `desk`, `takeover` | `/desk` |
| M5 | Contacted, resolved, rescued %, time to resolve | `src/desk/numbers.ts` | `numbers` | `/numbers` |
| M6 | Personal data, promises, STOP | `src/pii.ts`, `src/agent/replies/`, `optOut` in `flow.ts` | `pii`, `replies`, `flow` | |
| G1 | Eval harness, rupees per rescue | `eval/run.ts`, `src/cost.ts` | `cost` | `/numbers` |
| G2 | Settings per brand | `src/brands.ts` | `flow`, last part | `/numbers`, "Brands" |
| Bonus | Pincode check, replies in Hindi and Tamil script | `checkPincode` in `flow.ts`, `src/agent/replies/` | `flow`, `replies` | `/` |

Not built: voice calls. Why, and what else we left out: see the scope in [docs/discovery.md](docs/discovery.md).
