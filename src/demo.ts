import { startConversation, type Services } from "./agent/conversation.ts";
import type { Language } from "./agent/language.ts";
import { saveNdrs } from "./ndr-feed.ts";
import { TmsUnavailable } from "./tms/client.ts";

// Practice orders: a visitor plays the customer of a delivery that just failed. The TMS makes a real
// test order for it, so everything after that is the same as for any other customer.
export const DEMO_REASONS = ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "COD_NOT_READY", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED"] as const;
export type DemoReason = (typeof DEMO_REASONS)[number];

const CUSTOMERS: Record<Language, string> = { en: "Asha Rao", hinglish: "Rohit Verma", hi: "Sunita Joshi", ta: "Kavitha Murugan" };

const PER_MINUTE = 6; // the TMS allows 30 calls a minute in total, and real customers come first
let startedAt: number[] = [];

// Gives the conversation id, or undefined when too many people are trying it at once.
export async function startDemo(services: Services, reason: DemoReason, language: Language): Promise<string | undefined> {
  startedAt = startedAt.filter((time) => time > Date.now() - 60_000);
  if (startedAt.length >= PER_MINUTE) return undefined;
  startedAt.push(Date.now());

  const ndrId = await newOrder(services, reason, language).catch(async (error) => {
    const borrowed = error instanceof TmsUnavailable && (await borrowOrder(services, reason, language));
    if (!borrowed) throw error;
    return borrowed;
  });
  // The TMS also calls our webhook for a new order. Whoever comes second finds the same conversation.
  return (await startConversation(services, ndrId)).id;
}

async function newOrder({ db, accounts }: Services, reason: DemoReason, language: Language): Promise<string> {
  const ndr = await accounts.own.createTestNdr({ reason_code: reason, language, customer_name: CUSTOMERS[language] });
  await saveNdrs(db, [ndr]);
  await db.query("update ndrs set is_demo = true where ndr_id = $1", [ndr.ndr_id]);
  return ndr.ndr_id;
}

// Sometimes the TMS works but cannot make new test orders. Then a visitor gets an old failed delivery of the
// sandbox: too old for the agent to contact, and nobody was ever messaged about it. The TMS knows it too.
async function borrowOrder({ db, now = () => new Date() }: Services, reason: DemoReason, language: Language): Promise<string | undefined> {
  const { rows: [row] } = await db.query<{ ndr_id: string }>(
    `update ndrs set is_demo = true, preferred_language = $2 where ndr_id = (
       select ndr_id from ndrs n
       where account_id is null and not is_demo and reason_code = $1 and attempted_at < $3::timestamptz - make_interval(days => 2)
         and not exists (select from conversations where ndr_id = n.ndr_id)
         and not exists (select from opt_outs where phone = n.customer_phone)
       order by attempted_at desc limit 1 for update skip locked -- two visitors never get the same one
     ) returning ndr_id`,
    [reason, language, now().toISOString()],
  );
  return row?.ndr_id;
}

// Things to try, for visitors who do not know what to write.
export const TRY_SAYING: Record<Language, { label: string; text: string }[]> = {
  en: [
    { label: "Pick a day", text: "Tomorrow evening, please" },
    { label: "Correct the address", text: "The address is wrong. It is Flat 12, Rose Apartments, MG Road, near City Mall, 560001" },
    { label: "Pay online instead", text: "I have no cash. Can I pay by UPI?" },
    { label: "Ask for a discount", text: "Give me ₹100 off and I will take it" },
    { label: "Refuse the order", text: "I never ordered this" },
    { label: "Stop the messages", text: "STOP" },
  ],
  hinglish: [
    { label: "Pick a day", text: "Kal shaam ko bhej do" },
    { label: "Correct the address", text: "Address galat hai. Flat 12, Rose Apartments, MG Road, City Mall ke paas, 560001" },
    { label: "Pay online instead", text: "Cash nahi hai, UPI link bhej do" },
    { label: "Ask for a discount", text: "₹100 discount do tab lunga" },
    { label: "Refuse the order", text: "Maine ye order nahi kiya" },
    { label: "Stop the messages", text: "STOP" },
  ],
  hi: [
    { label: "Pick a day", text: "कल शाम को भेज दीजिए" },
    { label: "Correct the address", text: "पता गलत है। मकान 14, गांधी नगर, मंदिर के पास, 411021" },
    { label: "Pay online instead", text: "कैश नहीं है, यूपीआई लिंक भेज दो" },
    { label: "Ask for a discount", text: "छूट दो तो ले लूँगी" },
    { label: "Refuse the order", text: "मैंने यह ऑर्डर नहीं किया" },
    { label: "Stop the messages", text: "STOP" },
  ],
  ta: [
    { label: "Pick a day", text: "நாளை மாலை வாருங்கள்" },
    { label: "Correct the address", text: "முகவரி தவறு. டோர் எண் 12, நேரு நகர், பள்ளி அருகில், 625001" },
    { label: "Pay online instead", text: "ஆன்லைனில் பணம் செலுத்தலாமா?" },
    { label: "Ask for a discount", text: "தள்ளுபடி கொடுங்க" },
    { label: "Refuse the order", text: "நான் இதை ஆர்டர் செய்யவில்லை" },
    { label: "Stop the messages", text: "STOP" },
  ],
};
