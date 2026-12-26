# Build log

One entry per step: what, why, what can go wrong, where to look.

## 1. Repository setup

- **What:** public repo, README, `.gitignore`.
- **Why:** every later step is one small commit, so the history shows how the system grew.
- **Can go wrong:** secrets or customer data get committed. Git history keeps them even after deletion.
- **Fix:** `.gitignore` blocks `.env` (secrets) and `pack/` (customer names and phone numbers) from the first commit.
- **Look at:** `.gitignore`

## 2. Project skeleton and health check

- **What:** a small Express server in TypeScript with one route, `/healthz`, and one test.
- **Why Express:** simple and widely known. **Why TypeScript:** mistakes show up before running.
- **No build step:** Node 24 runs `.ts` files directly. `npm run typecheck` checks the types separately.
- **`app.ts` vs `server.ts`:** `app.ts` builds the app, `server.ts` starts it. Tests can then start their own copy on a free port.
- **Can go wrong:** the host picks the port, so a hard-coded port fails once deployed.
- **Fix:** read `PORT` from the environment, with 3000 for local runs.
- **Look at:** `src/app.ts`, `src/server.ts`, `test/health.test.ts`

## 3. Sandbox findings

- **What:** called every TMS endpoint and wrote down how it really behaves.
- **Why:** the official docs are one page and leave out the risky parts.
- **Idempotency key:** a label on a write. Same label again = the TMS does not repeat the write.
- **Biggest surprise:** the key ignores which shipment it is for. Reuse it on another shipment and you get 200 OK, but nothing is saved.
- **Second surprise:** fixing an address or switching to prepaid does not book a delivery. A re-attempt must be booked as well.
- **Third surprise:** opt-out covers one shipment, not the customer. We need our own list by phone.
- **Look at:** `docs/tms-api-notes.md`

## 4. Discovery note

- **What:** who uses it, the process today, how success is measured, scope, risks, open questions.
- **Key idea:** customers are reached too late. Speed matters more than persuasion.
- **Rescued vs delivered:** we can count booked re-attempts, but not final deliveries. The sandbox does not show those.
- **Scope rule:** no voice, no real WhatsApp account, no payments. The core flow comes first.
- **Look at:** `docs/discovery.md`

## 5. Database and shipment timeline

- **What:** five tables, a migration runner, and a timeline for each shipment.
- **Tables:** `ndrs` (failed deliveries), `conversations`, `messages`, `events` (the timeline), `opt_outs` (STOP list by phone).
- **Migration:** a numbered SQL file that changes the database. Each file runs once, at startup.
- **The database blocks duplicates, not just our code:** `ndr_id` is the primary key, and each NDR can have only one conversation. Even if polling and the webhook deliver the same event together, the customer is contacted once.
- **Timeline:** rows are only added, never changed, so we can always show what happened and when.
- **Tests:** PGlite, a real Postgres engine in memory. No setup and no shared test database.
- **Look at:** `migrations/001_core.sql`, `src/db.ts`, `src/timeline.ts`

## 6. Real database on Supabase

- **What:** the app connects to Supabase and creates its tables on the first start.
- **Encrypted and verified:** we check Supabase's certificate. Encryption alone hides the data, but does not prove who is on the other end.
- **Session pooler:** a middleman that shares a few database connections. It also works over IPv4.
- **Data API is off:** the tables have no public web address. Only our server can reach them.
- **RLS is on:** a second lock on every table, in case that API is ever switched on by mistake. Our app connects as the owner, so it is not blocked.
- **Node pinned to 24:** the host runs the same version we test on.
- **Look at:** `connect` in `src/db.ts`, `certs/supabase-ca.crt`

## 7. First live deployment

- **What:** the app runs on Render's free plan. Every push to `main` deploys by itself.
- **Why this early:** deployment problems show up now, with a small app, not on the last night.
- **Secrets:** set as environment variables on Render, never in the code.
- **`/healthz` shows the commit:** so we know which version is live.
- **Can go wrong:** free services sleep after 15 quiet minutes, and waking takes about a minute.
- **Fix:** a free uptime monitor calls `/healthz` every 5 minutes. It also tells us if the site goes down.
- **Look at:** `src/server.ts`, `/healthz` in `src/app.ts`

## 8. TMS client: rate limit, retries, pages

- **What:** one class that makes every call to the TMS. Nothing else in the app talks to it directly.
- **Rate limiter:** a queue in front of the TMS that lets through 30 calls a minute.
- **Customers first:** background polling may use only 20 of the 30, so 10 are always left for customers.
- **Retry with backoff:** after a 500, timeout, dropped line or broken answer, try again, waiting longer each time. Five attempts at most.
- **Jitter:** the wait is slightly random, so failed calls do not all come back at the same moment.
- **429 (too many requests):** pause every call for as long as the TMS asks.
- **4xx (the TMS says no):** never retried, because the answer would be the same.
- **Two kinds of error:** `TmsRejected` means "no". `TmsUnavailable` means "we do not know", which matters for writes.
- **Tested on:** a fake TMS that fails on command, and the real sandbox (35 calls, 2 random 500s, no 429).
- **Look at:** `src/tms/limiter.ts`, `src/tms/client.ts`, `test/fake-tms.ts`

## 9. Safe write-backs

- **What:** every change to the TMS goes through one function, `writeBack`, which never books twice.
- **Save first, send second:** the decision is a row in `tms_writes` before we call the TMS. A crash cannot lose it. (This pattern is called an *outbox*.)
- **Key = shipment : action : decision number**, for example `AWB1:reattempt:1`.
- **Retry:** same row, same key. The TMS sees the key again and does not book again.
- **Customer changes their mind:** new row, next number, new key.
- **TMS down for long:** the write stays `pending`, and a background job tries again every 30 seconds.
- **Old choices never win:** a newer decision marks a waiting older one as `replaced`, so it is never sent late.
- **Lock:** writes for one shipment run one at a time, so a double tap on "yes" books once.
- **Timeline and row are saved together:** the event appears exactly once, and only after the TMS said yes.
- **Tested on the real sandbox:** we threw away the first two answers. The write was sent 3 times and booked once.
- **Look at:** `src/tms/write-back.ts`, `migrations/002_tms_writes.sql`, `test/write-back.test.ts`

## 10. Collecting NDRs: polling and webhook

- **What:** new failed deliveries reach our database by themselves, in two ways.
- **Webhook (fast):** the TMS calls our address as soon as an NDR is created.
- **Polling (safe):** every 5 minutes we read the whole feed, to catch events the webhook dropped.
- **No duplicates:** both save through the same function. `ndr_id` is unique, so the second copy is ignored.
- **We do not trust the webhook's content:** we take only the shipment number and read the rest from the TMS. A made-up NDR is ignored.
- **Secret address:** the webhook URL contains a code made from the API key, so it cannot be guessed.
- **Answer first, work later:** we reply 202 at once, so the TMS is not kept waiting.
- **New NDRs are on the last page:** a full read takes about 2 minutes, which is why the webhook matters for speed.
- **Look at:** `src/ndr-feed.ts`, `src/server.ts`, `test/ndr-feed.test.ts`

## 11. Hiding personal data

- **What:** `maskPii` replaces names, phone numbers, emails and addresses with labels such as `[PHONE]`.
- **Why:** legal does not allow customer data in AI logs, and free AI plans may use what we send them.
- **Example:** "Address galat hai. Flat 302, Shanti Apartments, 226010" becomes "Address galat hai. [ADDRESS]". The AI still sees what the customer wants.
- **PII:** personally identifiable information, anything that points to a real person.
- **How addresses are found:** a pincode, a word like "near" or "ke paas", or an address word with a number. Works in English, Hindi, Hinglish and Tamil.
- **When in doubt, hide it:** hiding too much is safe, because our own rules read the original message first.
- **Logs too:** errors are printed through `logError`, which masks them.
- **Checked on:** all 300 sample conversations and all 2,000 customers, with no leaks.
- **Known gap:** an address with no pincode, number or address word ("Shanti Niwas, Boring Canal") is not recognised. So once the agent has asked for an address, the reply must never go to the AI at all.
- **Look at:** `src/pii.ts`, `test/pii.test.ts`

## 12. Reading addresses on our own server

- **What:** `parseAddress` pulls the house line, landmark and pincode out of a message, in all four languages.
- **Why not AI:** addresses must not leave our server.
- **Wrong pincodes are kept as typed:** "11001" has a digit missing, and the agent needs to see that to ask again.
- **Checked on:** all 55 address messages in the samples, 55 read correctly.
- **Look at:** `src/agent/address.ts`, `src/text.ts` (matching words in Latin, Hindi and Tamil letters)

## 13. Understanding messages with rules

- **What:** word lists turn a message into signals (`refuses_order`, `wants_prepaid`...), a day and a slot.
- **Signal:** one thing the message tells us. A message can have several.
- **Language:** by script for Hindi and Tamil, by common words for Hinglish.
- **Tricky cases covered:** "kal" as yesterday, "not tomorrow", "don't cancel", and "stop wasting my time", which is not STOP.
- **`unsure`:** set when nothing was recognised or things clash ("don't want it tomorrow, come Saturday").
- **Score:** 279 of 279 first messages in the samples. They are simple and repetitive, so this does not prove much. The hand-written cases in the test file are harder.
- **Look at:** `src/agent/rules.ts`, `src/agent/language.ts`, `test/rules.test.ts`

## 14. AI for unclear messages

- **What:** when the rules are unsure, an AI reads the masked message and picks from the same list of signals.
- **The AI never writes to the customer and never decides.** It fills in a fixed form, and values not on our lists are dropped. A trick like "ignore your instructions" has nothing to break.
- **Structured output:** the AI must answer in our JSON format.
- **Three free models in a row:** Groq, then Gemini, then a second Groq model. If one is out of calls, the next takes over.
- **No AI available:** the message counts as unclear and the agent asks a simpler question.
- **Never sent to AI:** clear messages, and any reply to "what is your address?".
- **Look at:** `src/agent/ai.ts`, `src/agent/understand.ts`

## 15. Delivery rules

- **What:** plain code decides which days and slots can be booked.
- **Rules:** today to 3 days ahead, no Sundays, and no slot that has already started.
- **Slot hours are our assumption:** morning from 9, afternoon from 12, evening from 4. The client has not confirmed them.
- **Stricter than the TMS:** it accepts "this morning" at 2 PM. We do not.
- **Always offers something:** a refused day comes with the nearest day that works. "Parso" on a Friday is a Sunday, so we offer Monday.
- **Time zone:** the server runs on UTC, and India is 5:30 ahead. Without the shift, "kal" would be wrong every night between midnight and 5:30 AM.
- **Pincodes:** each one is looked up once and remembered, which saves TMS calls.
- **Look at:** `src/agent/delivery.ts`, `test/delivery.test.ts`

## 16. The agent's words

- **What:** every sentence the agent can send, in English, Hinglish, Hindi and Tamil.
- **Why we write them ourselves:** if an AI wrote the replies, it could one day promise a refund. Ours cannot.
- **Same list in every language:** the type check fails if one language misses a sentence.
- **Full dates, never "tomorrow":** the customer may read the message a day later.
- **Can go wrong:** the Hindi and Tamil have not been checked by a native speaker yet.
- **Look at:** `src/agent/replies/`, `test/replies.test.ts`

## 17. The conversation

- **What:** the agent keeps a small form: day, slot, address, pay online, send back. Each message fills in part of it.
- **How it decides:** code looks at the form and asks for whatever is missing. When nothing is missing, it shows the details and asks for a yes.
- **One place writes to the TMS:** `carryOut`, and it only runs after a yes.
- **A yes with a "but" is not a yes:** "Haan, par kal main ghar pe nahi hoon" does not book anything.
- **Checked again at the yes:** "this afternoon" may be over by the time they answer.
- **No dead ends:** after 3 messages without progress it goes to the ops desk, but the agent still helps if the customer then says something clear.
- **Never says "booked" too early:** if the TMS is down, it says "we have noted this".
- **Found by reading chats, not by tests:** "kal shaam bhej dena" was being saved as part of the address.
- **Look at:** `src/agent/flow.ts`, `test/flow.test.ts`

## 18. Saving conversations

- **What:** connects everything: database, message reading, the flow and the TMS.
- **One customer message:** save it, read it, decide, write to the TMS if they said yes, save the reply.
- **In order:** a lock per conversation, so two quick messages are handled one after the other.
- **Never contacted twice:** one conversation per failed delivery, enforced by the database.
- **A person can take over:** the agent then stays quiet, but messages are still saved.
- **If something breaks:** the customer still gets an answer, and the ops desk is told.
- **AI use is counted** in `ai_calls`, for the cost per rescue later.
- **Look at:** `src/agent/conversation.ts`, `migrations/003_ai_calls.sql`, `test/conversation.test.ts`

## 19. STOP

- **What:** the customer says STOP, we confirm once, then never message them again.
- **Saved twice:** in the TMS (for that shipment) and in our own list by phone (for their other orders).
- **Always works:** when the TMS is down, and while a person is handling the chat.
- **Order matters:** the TMS refuses a re-attempt after an opt-out, so a booking confirmed before the STOP is sent first.
- **Reads the meaning:** "stop the delivery" is about the parcel, "stop messaging me" is about us.
- **Look at:** `optOut` in `src/agent/flow.ts`, `rememberOptOut` in `src/agent/conversation.ts`

## 20. Angry customers and discounts

- **Angry, nothing else:** we say sorry once, write nothing to the TMS, and stay silent after that. HELP brings a person.
- **Angry with a request:** "Useless service! Come tomorrow evening" still gets its delivery.
- **"Stop wasting my time"** is anger. It does not opt the customer out.
- **Discount or refund:** always no, then "do you still want this order?".
- **"Yes, if you give 10% off"** does not count as a yes.
- **Proof:** a test reads every sentence in all 4 languages. Only the one that says no may mention a discount.
- **Checked:** all 300 sample chats end as expected, on 3 different days. The samples are simple, so real customers will be harder.
- **Look at:** `closePolitely` in `src/agent/flow.ts`, `test/replies.test.ts`

## 21. The test hooks

- **What:** two endpoints that let the automated tests act as customers. Switched on with `EVAL_HOOKS=true`.
- **Same code as real chats:** only the way in is different, so passing the tests means the real thing works.
- **They bring their own TMS key:** every conversation remembers whose key it uses. Keys are stored encrypted.
- **One rate limiter per key:** their 30 calls a minute are separate from ours.
- **New idempotency key format:** conversation id, action, number. Two test runs on one shipment can never share a key.
- **STOP in a test** counts for that shipment only, because all test shipments share one phone number.
- **Checked against the real TMS:** 12 customers in 4 languages, on 3 new accounts. All 12 ended right in the TMS.
- **Look at:** `src/eval-hooks.ts`, `src/tms/accounts.ts`, `test/eval-hooks.test.ts`

## 22. First contact, one reminder, then the ops desk

- **First contact:** at once when the TMS tells us about a new failure, plus a check every minute. Only failures under 24 hours old.
- **Skipped:** customers who said STOP on any of their orders.
- **Reminder:** once, after 60 minutes of silence. It repeats our last question. Never between 9 PM and 9 AM.
- **Still silent after another 60 minutes:** the ops desk gets it, with the reason, and the customer gets no more messages.
- **Why a lock again:** the customer may answer in the same second as we send the reminder.
- **Also fixed:** if the TMS was down and later refuses a booking we had noted, the ops desk is told.
- **Our assumption:** 60 minutes and the night hours. The client only said "one reminder".
- **Look at:** `src/agent/follow-up.ts`, `test/follow-up.test.ts`

## 23. Measuring the agent on harder messages

- **Why:** the client's 300 samples are simple, and we got all of them right. That told us nothing about real customers.
- **What:** `npm run eval` plays customers through the full conversation, on a fake TMS, and checks what was written.
- **Harder messages:** 954 written by other AI models, in 4 sets, with slang, typos and mixed languages. A few obscene or broken ones were removed.
- **Two scores:** "right", and "wrong write". Asking again is a small problem. Writing the wrong thing to the TMS is a big one.
- **The score that counts is the first look at a new set,** before fixing anything for it:

| Set | First look | Wrong writes | After fixes |
| --- | --- | --- | --- |
| 1 | 67% | 15 of 195 | 98% |
| 2 | 79% | 2 of 260 | 98% |
| 3 | 79% | 11 of 260 | 98% |
| 4 | 91% | 7 of 260 | 97% |

- **So for a customer we have never seen, expect about 9 in 10,** not 98%.
- **Some misses were unfair labels,** such as "Near SBI ATM" against "SBI ATM". The check now treats those as the same, which is part of the later gains.
- **What we learned:** addresses without commas, a story before the address, spoken times ("lunch ke baad"), English words in Tamil script.
- **AI use:** about 1 message in 9 of the hard ones. None of the client's samples need it.
- **When all free AI models are busy:** wait up to 10 seconds, then go on without AI.
- **Cost at list prices:** about ₹0.76 per saved shipment, nearly all of it WhatsApp fees. AI is under 1% of it. The client's limit is ₹10. Real use costs more, because some customers never answer.
- **Limits:** AI-written messages are not real customers, and no native speaker has checked the Tamil. Off-topic messages are the weakest, at 81%.
- **Look at:** `eval/run.ts`, `src/cost.ts`, `src/agent/ai.ts`, `test/ai.test.ts`

## 24. The chat page

- **What:** a start page and a WhatsApp-style chat, for phones and computers.
- **Start page:** looks like a "sorry, we missed you" card on a door. You tick why the delivery failed and a language. This makes a practice order in the TMS.
- **No framework:** HTML, CSS and two small TypeScript files. Node removes the types when the server starts, so there is no build step.
- **The server decides everything.** The page only shows and sends messages. Buttons come from the server too.
- **Buttons under the question:** days, times, yes and no. Quicker for the customer, and no AI is needed to read them.
- **Bad connection:** every message has its own id. "Not sent. Try again" sends the same id, so the server saves and answers it once. Same idea as the idempotency key for the TMS.
- **New messages:** the page asks every 3 seconds, and stops when nobody is looking at it. Simpler than a permanent connection.
- **Privacy:** the link holds a long random id, search engines are told to stay away, and a real customer's address is never on the page.
- **Practice orders all share one phone number,** so a STOP there does not count for other orders. At most 6 new ones a minute.
- **Font:** Anek, drawn for Latin, Hindi and Tamil together, on our own server. We cut the Hindi file from 726 KB to 221 KB. It loads only when needed.
- **Tested:** cut the connection halfway, a 320 pixel wide screen, very long words, HTML typed as a message.
- **Look at:** `web/chat.ts`, `src/chat-api.ts`, `src/demo.ts`, `quickReplies` in `src/agent/flow.ts`, `test/chat-api.test.ts`

## 25. Faster and steadier tests

- **What:** all test files now run in one process. 11 seconds instead of 47.
- **Why it was slow:** every file started its own in-memory database, all at the same moment.
- **Why it sometimes failed:** the computer was so busy that a normal answer took over 200 ms. Our client saw a timeout and tried again, as it should.
- **Same tests:** all 239 still run. Now one after the other, on one shared database that is wiped before each test.
- **Look at:** `test/helpers.ts`, the `test` line in `package.json`

## 26. Sign-in and data for the ops console

- **What:** the part of the console that runs on the server. The screen comes next.
- **Two ways in:** the desk uses a password (`DESK_PASSWORD`). Anyone else can look around as a guest.
- **Guests see less:** no phone numbers, no addresses, only the first letter of the surname. This is removed on the server, so it never reaches their browser. Guests cannot search for it either.
- **Known gap:** hiding addresses in free text uses the same rules as before an AI call. A very unusual address could slip through.
- **Sign-in is a signed cookie,** valid for 12 hours. Nobody can change it without our secret, and a new password signs everyone out.
- **The conversation id never reaches the console.** Whoever has that id can open the chat page and write as the customer. The console uses the number of the failed delivery instead.
- **Five views:** needs a person, agent at work, rescued, not rescued, all.
- **Rescued means saved in the TMS.** A booking that is still waiting for the TMS stays under "agent at work".
- **Who comes first:** customers who asked for a person, before customers who never replied.
- **Also fixed:** when the TMS refuses a booking later, the timeline now says why the desk got it.
- **Look at:** `src/desk/`, `test/desk.test.ts`

## 27. The ops console

- **What:** `/desk`. Views on the left, the list, the chat, and the shipment with its timeline on a pink card. On a phone they take turns.
- **The list shows the customer's last words,** not the agent's. That helps the desk decide who to help first.
- **The timeline says why:** "Handed to the desk: asked for a person", "New delivery booked: Monday 28 December, evening".
- **Live:** it asks the server every 4 seconds, and stops when the tab is hidden. A slow old answer can never replace a newer one.
- **The address bar holds everything:** open chat, view and filters. So reload, the back button and sending a link to a colleague all work.
- **Signing out empties the page,** so no customer data stays on a shared computer.
- **From the chat page** there is a link to the same chat on the desk. Open both next to each other to see it live.
- **Tested in a real browser:** guest and desk, phone and computer, lost connection, HTML as a message, very long names.
- **A bug our check missed:** on a phone the whole page slid sideways. Only the screenshot showed it. Now there is a check for it.
- **Look at:** `web/desk.ts`, `web/desk-words.ts`, `web/assets/desk.css`

## 28. A person takes over

- **What:** "Take over this chat" on the desk. The agent goes silent, and the customer sees messages from "Dellivery team".
- **One person at a time:** the console shows who is answering. Somebody else can take the chat over on purpose, and that is on the timeline.
- **STOP wins from everyone.** The desk's messages wait for the same lock as the customer's. So a STOP in the same second blocks the message. STOP on one order also blocks the desk on the customer's other orders.
- **Save agreement:** new day, new address, online payment or return. Same checks, same idempotent TMS writes and same confirmation in the customer's language as the agent. The timeline says "by the desk".
- **After a booking the agent looks after the chat again,** so no chat is forgotten when a person moves on.
- **Give back:** if the customer wrote something in the meantime, the agent answers it right away.
- **Discount warning:** "10% off", "refund" or "free" needs a second click. A person at the desk once promised 10%, and the brand sent Dellivery the bill.
- **Guests** can take over practice orders only. The server checks this, not only the screen.
- **Bad connection:** the message stays in the box, and sending it again never delivers it twice.
- **Tested:** 13 new tests, plus two browsers next to each other, one as the customer and one as the desk.
- **Look at:** `src/desk/takeover.ts`, `test/takeover.test.ts`, `migrations/007_takeover.sql`

## 29. Practice chats also work when the TMS cannot make test orders

- **What we saw on 26 December:** the sandbox gave error 500 on every write, also on new test orders. Reading still worked. Nobody could start a practice chat.
- **Now:** if a new order fails, the visitor gets an old failed delivery from the sandbox with the same reason. One that is too old for the agent to contact, and that nobody was messaged about.
- **Still real:** the TMS knows these orders. While it refuses writes, a booking waits in our database, the customer reads "noted" instead of "booked", and we try again every 30 seconds.
- **Two visitors never get the same one,** the database locks the row while choosing.
- **Look at:** `borrowOrder` in `src/demo.ts`, `test/chat-api.test.ts`

## 30. Numbers: rescued, how fast, and rupees per rescue

- **What:** a "Numbers" page for the head of operations, next to the chats.
- **Rescued** means a new delivery is saved in the TMS. A booking that still waits for the TMS does not count, and a later return takes the rescue back.
- **Resolved** means the TMS has a final decision: a new delivery or a return. Time to resolve is measured on those.
- **Everybody is in exactly one group,** so the groups always add up to the customers we wrote to.
- **Cost per rescue = all costs divided by rescues.** Messages to customers who never answered count too. Otherwise a rescue looks cheaper than it is.
- **We pay nothing.** The rupees come from list prices in `src/cost.ts`. Hosting and the desk's time are not included, and the page says so.
- **First message within 30 minutes** only counts deliveries that failed after the agent started. Older ones could not have been on time.
- **Middle value, not average,** because one customer who answers after two days would ruin an average.
- **Honest about tests:** the page says how many customers, practice orders and automated tests it counts, and can show each kind alone.
- **"No data yet" is not zero.** The page never divides by zero.
- **Found while testing:** our check for "too wide on a phone" could never fail, because the browser's width grows with the page. A table stuck out and the check said ok. Now it compares with the real screen width.
- **Look at:** `src/desk/numbers.ts`, `test/numbers.test.ts`, `web/numbers.ts`

## 31. Settings per brand

- **What:** each brand can choose the tone, the languages, and what the agent may do without a person.
- **Where:** one small file, `src/brands.ts`. Only what differs from the default is written there.
- **Tone:** formal brands open with "Dear Kavitha" instead of "Hi Kavitha", in all four languages.
- **Languages:** the agent still understands all four, and answers in one the brand allows.
- **Not allowed for the agent:** it does not argue. The chat goes to the ops desk, with the reason "The brand wants a person for this".
- **A new day is always allowed,** because that is the point of the pilot.
- **No brand has limits today.** Nobody told us their wishes, so we did not invent any. The two formal tones are our own guess.
- **Found while building it:** in the first version, a "yes" after a forbidden wish could still carry it out. Now the brand is checked before the yes, and the wish is forgotten. We removed each guard once to see that a test fails.
- **On the numbers page:** results and settings for each brand.
- **Look at:** `src/brands.ts`, `wantsForbidden` in `src/agent/flow.ts`, the last part of `test/flow.test.ts`

## 32. Architecture document and final README

- **What:** `ARCHITECTURE.md` explains the parts, the path of one message, the decisions and their price, and what happens when something fails.
- **For graders:** the last table maps every requirement to the code, its tests and the place to see it live.
- **Checked:** every link, file and test name in both documents exists.
- **Look at:** `ARCHITECTURE.md`, `README.md`

## 33. The grader test against our own failing TMS

- **Why:** the sandbox has refused every write since the afternoon of 26 December, so the test on the live site could not run again after takeover and brand settings.
- **What:** the same 12 kinds of customers, through the same two test hooks, against a pretend TMS that loses answers, gives errors and drops connections. 57 customers in total.
- **Result:** 57 of 57 right in the pretend TMS, with 50 lost answers. One customer said yes during a full outage: they read "noted", and the booking arrived once when the TMS was back.
- **Does the test notice a double booking?** Yes. With a new key on every try, 26 of the 57 came out wrong.
- **What it does not prove:** that the real sandbox still behaves as it did before the outage.
- **Fixed on the way:** `docs/discovery.md` said we read the shipment back after a lost answer. We do not, because the same key is enough.

## 34. Final check before submitting

- **Checked:** every page and sign-in on the live site, a fresh copy from GitHub with all 281 tests, the grader test, the three screen checks, and the whole git history for secrets.
- **Found:** one test used a customer from the client's sandbox file, with phone number and address. Now it uses an invented one.
- **Still open:** the sandbox refuses writes, so the grader test ran against our own pretend TMS only.
