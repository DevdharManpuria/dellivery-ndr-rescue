# Discovery note: NDR rescue pilot

Sources: client brief, kick-off call, 2,000 NDR events, 300 sample conversations, and our own
[tests of the TMS sandbox](tms-api-notes.md).

## The problem

About 18% of cash-on-delivery (COD) orders fail on the first attempt. Each one that is returned (RTO)
costs the brand ₹150 to ₹200. The desk reaches only 35% of these customers, usually after the courier has
already marked the parcel for return. **The main problem is speed, not persuasion.**

## Users

| Who | What they need |
|---|---|
| Customer | Fix the delivery in a few messages, in their own language |
| NDR desk (40 people, led by Fatima) | See every conversation, take over the hard ones |
| Ops head (Ritu) | Rescue numbers and cost per rescue |
| TMS engineer (Karan) | No overload and no double bookings |
| Brands | Fewer returns, no promises made in their name |

## Today and with the pilot

- **Today:** delivery fails → spreadsheet → manual call → often too late → RTO.
- **Pilot:** delivery fails → agent messages the customer → customer confirms a fix → TMS is updated →
  courier sees it on the next run. The desk handles only silent, angry or unusual cases.

## Success metrics

| Metric | Today | Target | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | Returned ÷ shipped. Needs Dellivery's final delivery data |
| Re-attempt success | not given | above 70% | Delivered ÷ re-attempts booked. Needs the same data |
| Median time to resolve | not given | under 2 hours | First message to confirmed outcome |
| First contact | often too late | within 30 minutes | Failed attempt to first message |
| Cost per rescue | not given | under ₹10 | AI and message cost ÷ rescued shipments |

**Must stay at zero:** double bookings, messages after STOP, promises of refunds or discounts.

**Limit of the pilot:** the sandbox never showed us whether a re-attempt was delivered. Our console counts a
shipment as *rescued* when a re-attempt is booked. That is a leading sign, not the final result.

## Scope

**In:** all five failure reasons; English, Hindi, Hinglish and Tamil; new slot, corrected address with
pincode check, switch to prepaid, RTO; one reminder; STOP; TMS write-back; shipment timeline; ops console
with human takeover; metrics.

**Out, and why:**

- **Real WhatsApp Business account:** needs approval that will not fit in 5 days. We use a web chat instead.
- **Voice calls:** chat must work first.
- **Taking payments:** the TMS already sends the payment link.
- **Refunds, discounts, order changes:** the brand's decision, never the agent's.
- **Predicting which orders will fail:** needs history we do not have.

## Risks

| Risk | What we do |
|---|---|
| The same re-attempt is booked twice | Same idempotency key on every retry, and one write per confirmed decision |
| TMS fails or loses a response | Save the decision first, then retry with the same key |
| 30 calls a minute, but a full poll takes 40 | Customer write-backs go first, polling waits |
| Customer data reaches an AI company | Mask names, phones and addresses before any AI call |
| AI misunderstands | AI only reads the message. Fixed rules decide, and the customer confirms before any write |
| Agent promises a discount | Replies come from fixed templates |
| "Stop wasting my time" treated as STOP | Read the meaning, not just the word |
| "Parso" falls on a Sunday | Say so and offer the next valid day |
| Free AI limit runs out | Rules handle clear messages, a second AI provider is the backup, then the desk |

## Questions for Dellivery

We go ahead with the default until someone answers.

| Question | For | Default |
|---|---|---|
| May we message at night? About half the failures in the data are between 9 PM and 9 AM | Legal, Ritu | Message straight away |
| Does STOP cover all of a customer's orders? The TMS records it for one shipment only | Legal | Yes, all orders |
| What are the hours of each slot? | Karan | Morning from 9, afternoon from 12, evening from 4 |
| Customer picks prepaid but does not pay. Does the courier take cash? | Karan | Book the re-attempt, promise nothing |
| Is the RTO rate measured on all orders or only COD? | Ritu | COD only |
