import { has, toAsciiDigits, words } from "../text.ts";
import type { Slot } from "../tms/write-back.ts";
import { ADDRESS_WORDS, type AddressParts, looksLikeAddress, parseAddress } from "./address.ts";
import { detectLanguage, type Language } from "./language.ts";

// One message can carry several signals: "Useless service. Come tomorrow evening" is abuse and a request.
export const SIGNALS = [
  "stop", // never message me again
  "abuse",
  "yes",
  "no",
  "wants_order",
  "refuses_order", // not ordered, cancel, send it back
  "wrong_address",
  "address_is_right", // the courier was wrong
  "wants_prepaid",
  "asks_discount", // discount, refund, free delivery
  "asks_human",
  "asks_order_details", // which order, how much, who are you
  "off_topic",
] as const;
export type Signal = (typeof SIGNALS)[number];

export type DayRequest =
  | { offset: number } // days from today
  | { weekday: number } // 0 = Sunday
  | { date: number; month?: number }; // 26, or 26 December

export interface Understanding {
  signals: Signal[];
  day?: DayRequest;
  slot?: Slot;
  address?: AddressParts;
  language?: Language;
  unsure: boolean; // the rules found nothing, or things that do not fit together
  incomplete?: boolean; // what we found is right, but there may be more in the message
}

const NO = "(?:nahi|nahin|nhi|nai)";
const DONT = "(?:do not|don'?t|dont)";

const STOP_ALONE = /^(?:please |pls |plz )*(?:stop|unsubscribe|opt ?out|स्टॉप|நிறுத்துங்கள்|நிறுத்து)(?: (?:stop|please|pls|plz|now|it|karo|करो))*$/iu;
const STOP_MESSAGES = words(
  `stop (?:messaging|texting|contacting|calling|sending|spamming|bhejna|(?:these |all |the |your )?(?:messages?|msgs?|sms))
  |(?:${DONT}|never) (?:message|msg|text|contact|disturb|send (?:me )?(?:any )?(?:more )?(?:messages?|msgs?|sms))
  |(?:messages?|msgs?|sms|texts?|notifications?) (?:bhejna |karna |aana )?(?:band|bandh|mat|nahi chahiye|nhi chahiye)(?: karo| kar do| bhejo)?
  |(?:messages?|msgs?|sms|spam|whatsapp) (?:\\S+ ){0,1}(?:${NO}|mat|band|bandh)(?! (?:mila|aaya|aya|dekha|padha|samajh|samjha|pata|hai kya))
  |(?:remove|delete) (?:me|my \\S+) from|(?:band|bandh|stop) (?:karo |kar do )?(?:(?:ye|yeh|sab|saare|in|apne) )*(?:messages?|msgs?|sms|texts?)|(?:no|any) more (?:messages?|msgs?|texts?|sms|updates?|notifications?)|opt me out
  |unsubscribe|opt ?out|(?:remove|delete|block) (?:my|this) number|take me off`,
  "(?:मैसेज|मेसेज|संदेश|एसएमएस)(?: \\S+)? (?:भेजना |करना )?(?:मत|बंद|नहीं चाहिए)(?: करो| भेजो| कीजिए| भेजिए)?|(?:मेरा नंबर|नंबर) (?:हटा|डिलीट|ब्लॉक)",
  `(?:செய்தி|மெசேஜ்|மெசேஜும்|நோட்டிபிகேஷன்|எஸ்எம்எஸ்)\\S*(?: \\S+){0,2}? (?:அனுப்பாதீ|அனுப்ப வேண்டாம்|அனுப்ப வேணாம்|வேண்டாம்|வேணாம்|வரக்கூடாது|நிறுத்து|நிப்பாட்டு)
  |(?:வேண்டாம்|வேணாம்)\\S* (?:\\S+ ){0,2}(?:நோட்டிபிகேஷன்|மெசேஜ்)|ஸ்டாப் (?:\\S+ ){0,2}மெசேஜ|நோ மோர் மெசேஜ|(?:வாட்ஸ்அப்|மெசேஜ்) (?:\\S+ )?பண்ணாதீ|(?:பிளாக்|ப்ளாக்) பண்ணி|அனுப்புறதை (?:நிறுத்து|நிப்பாட்டு)`,
);

const HELP_ALONE = /^(?:please )?(?:help|madad|मदद|உதவி)(?: (?:me|please|karo|chahiye|चाहिए|வேண்டும்))?$/iu; // we tell angry customers to write HELP

const PATTERNS: Partial<Record<Signal, RegExp>> = {
  abuse: words(
    `useless|idiots?|stupid|fools?|go to hell|worst|pathetic|shut up|bastards?|fuck(?:ing|ers?)?|shit|bullshit|wasting my time
    |bekaar|bekar|pagal|bakwas|faltu|dimaa?g kharab|tam(?:ee|i)z|badtam(?:ee|i)z|ghatiya|bewakoof|bewkoof|nalayak|nikamm[ae]|ullu|third class|cheaters?|crap|rubbish|nonsense|disgusting|aukaat|never order(?:ing)? (?:from you |here )?again|disturb mat|dimaa?g mat|saale?|harami|kamine|kutte|kutta|gadhe|gadha|chutiy[ae]|bhenchod|madarchod|mc|bc`,
    "बेकार|पागल|बकवास|फालतू|फ़ालतू|दिमाग (?:खराब|ख़राब)|घटिया|तमीज़?|बदतमीज़?|बेवकूफ़?|निकम्मे|नालायक|परेशान मत|दिमाग मत|साले|हरामी|कमीने|कुत्ते|गधे|चूतिये",
    "பயனற்ற|தொல்லை|லூசு|நாய்|எருமை|அறிவில்ல|அறிவு இருக்கா|கேவலம|தொலைக்கிற|வேஸ்ட்|மொக்கை|போடா|மோசம்|முட்டாள்|பைத்திய|நாயே|மோசமான",
  ),
  wants_order: words(
    `(?:i|we|still) (?:do |really |still )?(?:want|need) (?:it|this|my|the)|(?:bring|deliver|send) (?:it|this)(?: again)?(?! back)|chahiye|chaiye|venum|vendum|${DONT} (?:cancel|return)|cancel mat`,
    "चाहिए|(?:रद्द|कैंसल|वापस) मत",
    "வேண்டும்|ரத்து செய்ய வேண்டாம்|ரத்து செய்யாதீர்கள்",
  ),
  refuses_order: words(
    `(?:never|didn'?t|did not|haven'?t|have not|not) (?:order|ordered|place|placed)|not (?:my order|mine|interested)
    |(?:${DONT}|no longer) (?:want|need)|cancel(?:led)?|return (?:it|this|the|kar)|(?:send|take) (?:it|this) back
    |stop (?:the |this |my )?(?:delivery|order|parcel)|(?:delivery|order|parcel) (?:rok|band)
    |order (?:hi )?${NO} (?:kiya|ki|kia|diya)|${NO} (?:chai?h?iye|lena|mangta|mangaya)|(?:w|v)aa?p[ai]s (?:le|bhej|kar)|rto|galti se order|ordered by mistake|vendaa?m
    |changed my mind|(?:already )?bought (?:it |one )?(?:from |somewhere |elsewhere)`,
    "ऑर्डर (?:ही )?नहीं|नहीं (?:चाहिए|लेना|मंगाया|मँगाया)|वापस (?:ले|भेज|कर)|रद्द|कैंसल|कैंसिल|गलती से ऑर्डर",
    "ஆர்டர் செய்யவில்லை|ஆர்டர் ?(?:ஏ|ே)? ?போடல|ஆர்டரே|ரத்து|கேன்சல்|ரிட்டர்ன்|வேண்டாம்|வேணாம்|தேவையில்லை|தேவை இல்லை|திருப்பி அனுப்ப|தப்பா ஆர்டர்",
  ),
  wrong_address: words(
    `(?:address|pata) (?:is |hi |to )?(?:wrong|incorrect|galat|incomplete|changed|badal|not (?:correct|right)|(?:sahi|theek|thik) ${NO})|(?:wrong|incorrect|galat|new|change (?:the |my )?) ?(?:address|pata)
    |(?:house|flat|ghar) (?:ka )?(?:no|number|num) (?:is |was )?missing`,
    "(?:पता|एड्रेस) (?:ही )?(?:गलत|ग़लत|अधूरा|बदल|(?:सही|ठीक) नहीं)|(?:गलत|ग़लत|नया) पता",
    "முகவரி (?:தவறு|தவறா|மாற)|தவறான முகவரி|புதிய முகவரி",
  ),
  address_is_right: words(
    `(?:address|pata) (?:is |hi |to |bilkul |already )*(?:correct|right|the same|same|sahi|theek|thik)(?! ${NO})|same address|(?:sahi|wahi|usi) (?:address|pate|pata)(?: par| pe)?`,
    "(?:पता|एड्रेस) (?:तो |बिल्कुल )?(?:सही|ठीक|वही)(?! नहीं)|(?:उसी|वही) (?:पते|पता|एड्रेस)",
    "முகவரி சரி(?!யில்லை| இல்லை)|அதே முகவரி",
  ),
  wants_prepaid: words(
    `(?:pay|paid|payment|paying) (?:it )?(?:online|now|digitally|by (?:card|upi))|online (?:pay|payment|kar)|upi|gpay|google pay|phonepe|paytm
    |(?:payment|pay|upi) link|link (?:bhej|send|do)|prepaid|cashless|card se (?:pay|payment)|debit card|credit card|net ?banking`,
    "ऑनलाइन|यूपीआई|भुगतान|पेमेंट लिंक",
    "ஆன்லைன|செலுத்த",
  ),
  asks_discount: words(
    `discounts?|refunds?|cash ?back|free (?:delivery|shipping)|(?:delivery|shipping) free|price cut|coupon|offer|compensation|(?:price|pais[ae]|pese|rate|daam) (?:thoda |kuch )?kam|(?:kam|sasta) (?:karo|kar do|lagao)|chh?oot|concession`,
    "छूट|रियायत|कम दाम|कम (?:करो|कर दो|कीजिए)|सस्ता|डिस्काउंट|रिफंड|रिफ़ंड|कैशबैक|(?:दाम|कीमत|पैसे) (?:कम|वापस)",
    "தள்ளுபடி|டிஸ்கவுண்ட்|ஆஃபர்|ஆபர்|ஃப்ரீ|இலவச|ரீபண்ட்|(?:விலை|பணம்|ரேட்|அமௌன்ட்) (?:\\S+ )?(?:குறை|கம்மி)|குறைச்சு|பணத்தை திரும்ப|பணம் திரும்ப|ரீஃபண்ட்",
  ),
  asks_human: words(
    `(?:talk|speak|connect|connect me|transfer(?: me| chat)?) (?:to|with) (?:a |an |your |the |some)?(?:human|person|agent|someone|one|manager|executive|real|live|customer|supervisor)
    |customer (?:care|support|service number)|(?:real|a|any) (?:person|human)|live agent|call (?:me|back)|(?:insaan|kisi|manager|agent|person|aadmi|banda|bande) se (?:baa?t|connect)
    |baa?t kar(?:a?[on]|wao|ao|ni|na)|(?:phone|call) (?:kar(?:o|na|iye|do)|lagao)|already paid|payment (?:ho gaya|kar diya)`,
    "(?:इंसान|किसी|मैनेजर|आदमी|एजेंट) से बात|बात (?:करा|करनी|करवा)|(?:फ़ोन|फोन|कॉल) (?:कीजिए|करो|करिए|लगाओ|कर दो)|कस्टमर केयर",
    "பேச வேண்டும்|பேசணும்|பேசனும்|மேலாளர்|மேனேஜ|வாடிக்கையாளர் சேவை|கஸ்டமர் கேர்|(?:போன்|கால்|போன் கால்) பண்ணு|போனை போடு|மனுஷ|மனித|ரியல் பர்சன்|ஆள் கிட்ட|ஆளுக",
  ),
  asks_order_details: words(
    `(?:what|which) (?:is (?:the |this |my |in )*)?(?:order|item|product|parcel|package)|what (?:did i|is this|is it|have i)|who (?:is this|are you)|how much|what amount
    |(?:kaun ?sa|konsa|kya|kiska|kis cheez ka) (?:order|item|parcel|saamaan|saman)|kitn[ae] (?:pais[ae]|ka|amount|rupay)|kitn[ae] (?:rupa?ye|rs|rupees)|(?:price|amount|rate) (?:kitna|details?)|(?:order|product|item|parcel) ka naam|kya (?:manga|mangwa)ya|bill (?:ka|ki|dikhao|bhejo)|(?:aap )?k(?:au|o)n (?:ho|hai|hain|bol)|kya hai (?:ye|yeh|isme)
    |(?:order|parcel) (?:ki |ka )?details?|details (?:bhejo|batao|do)|invoice|(?:total|exact) (?:amount|price)|order id|(?:kaun ?se|konse) product|(?:which|what) company`,
    "(?:कौन सा|क्या|किसका|किस चीज़? का) (?:ऑर्डर|सामान|पार्सल)|कितने? (?:पैसे|का|रुपये|रुपए)|(?:दाम|कीमत|अमाउंट) (?:क्या|कितना|कितनी)|(?:आप )?कौन (?:हो|हैं|है|बोल)|(?:ऑर्डर|पार्सल) (?:की |का )?(?:डिटेल्स?|जानकारी)|कितनी रक़?क?म",
    "என்ன ஆர்டர்|என்ன பொருள்|எந்த (?:ஆர்டர்|பொருள்|கம்பெனி|ஊர்)|எவ்வளவு|எவ்வளோ|எவ்ளோ|யார் நீங்க|நீங்கள் யார்|யாரு(?!கிட்ட)|பில் ",
  ),
  off_topic: words(
    "cricket|match|score|ipl|weather|mausam|baarish|barish|movie|film|joke|recommend|phone batao|gaana|song|election|news|recipe|wifi|job|train",
    "मैच|क्रिकेट|मौसम|बारिश|फिल्म|फ़िल्म|ट्रेन|फ़ोन बताओ|फोन बताओ|गाना|चुनाव",
    "மேட்ச்|கிரிக்கெட்|வானிலை|வெதர்|சினிமா|படம்|பாட்டு",
  ),
};

const YES = /^(?:yes|yeah|yep|yup|ok|okay|okey|sure|correct|right|confirm(?:ed)?|done|haa?n?|ji|sahi|theek|thik|bilkul|aama?|seri|no (?:problem|issue|worries)|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|ஆம்|ஆமா|ஆமாம்|சரி|👍|✅)(?![\p{L}\p{M}])/iu;
// "Haan, par kal main ghar pe nahi hoon": a yes with a "but" or a "not" is not a clear yes.
const BUT = words(
  `but|however|except|lekin|magar|par|not|can'?t|cannot|won'?t|don'?t|dont|${NO}|mat|illai`,
  "लेकिन|मगर|पर|नहीं|मत",
  "ஆனால்|இல்லை|வேண்டாம்|முடியாது",
);
const NO_START = new RegExp(`^(?:no|nope|nah|${NO}|नहीं|ना|இல்லை|illai)(?![\\p{L}\\p{M}])`, "iu");
const NOT_RIGHT = words(
  `(?:sahi|theek|thik) ${NO}|not (?:correct|right|ok|okay)|incorrect|wrong|galat`,
  "(?:सही|ठीक) नहीं|गलत|ग़लत",
  "சரியில்லை|சரி இல்லை|தவறு",
);

const DAYS: [RegExp, DayRequest][] = [
  // Longer names first: "day after tomorrow" also contains "tomorrow".
  [words("day after tomorrow|after tomorrow|day after|parson?|parso|(?:two|2) days (?:later|after)|naalai marunaal", "परसों|डे आफ्टर टुमारो", "நாளை மறுநாள்|நாளை மறுதினம்|நாளை மறு நாள்|நாளைக்கு மறுநாள்|நாளான்னைக்கு|நாளன்னைக்கு|(?:இரண்டு|ரெண்டு) நாள் கழி|டே ஆப்டர் டுமாரோ|டூ டேஸ் கழி|நாளை(?:க்கு)? கழி|டே அஃப்டர் டுமாரோ|அடுத்த நாளுக்கு அடுத்த நாள்"), { offset: 2 }],
  [words("tomorrow|next day|agle din|tommorow|tomorow|tommorrow|tmrw|tmr|kal|naalai|naalaikku|nalaiku", "कल|टुमारो|अगले दिन", "நாளை|டுமாரோ"), { offset: 1 }],
  [words("today|tonight|aaj|aj|innikku|inniku", "आज|टुडे", "இன்று|இன்னைக்கு|இன்னிக்கு|டுடே"), { offset: 0 }],
  [words("next week|agle (?:hafte|week)", "अगले (?:हफ्ते|हफ़्ते|सप्ताह)", "அடுத்த வாரம்"), { offset: 7 }],
  [words("sunday|sun|ravivaa?r|itvaa?r", "रविवार|इतवार", "ஞாயிறு|ஞாயிற்று"), { weekday: 0 }],
  [words("monday|mon|somvaa?r", "सोमवार", "திங்கள்|திங்கட்"), { weekday: 1 }],
  [words("tuesday|tue|tues|mangalvaa?r", "मंगलवार", "செவ்வாய்"), { weekday: 2 }],
  [words("wednesday|wed|budhvaa?r", "बुधवार", "புதன்"), { weekday: 3 }],
  [words("thursday|thu|thurs|guruvaa?r|veervaa?r", "गुरुवार|बृहस्पतिवार", "வியாழ"), { weekday: 4 }],
  [words("friday|fri|shukravaa?r", "शुक्रवार", "வெள்ளி"), { weekday: 5 }],
  [words("saturday|sat|shanivaa?r", "शनिवार", "சனி"), { weekday: 6 }],
];

const SLOTS: [RegExp, Slot][] = [
  [words("mornings?|mornin|mrng|(?<=(?:tomorrow|tmrw|today) )am|subah(?! se)|subha|subh|subhe|subeh|sube|sa[vw]ere|kaalai|(?:1st|first) half", "सुबह(?! से)|सवेर[ेा]|मॉर्निंग", "காலை|காலங்காத்தால|மார்னிங்"), "morning"],
  [words("afternoon|noon|dop[ae]h[ae]r|dophar|duphar|dupehar|lunch time|lunch ke baad|mathiyam|(?:2nd|second) half|(?:after|post) lunch", "दोपहर|आफ्टरनून", "மதியம்|மத்தியான|பிற்பகல்|ஆப்டர்நூன்"), "afternoon"],
  [words("evening|evng|eve|tonight|night|shaam|sham|shyam|raat|rat (?:ko|me|mein)|maalai", "शाम|रात|ईवनिंग|इवनिंग", "மாலை|இரவு|சாயங்கால|சாய்ந்தரம|சாய்ங்கால|சாயுங்கால|சாயந்தரம|சாயந்திரம|ஈவினிங்|நைட்|ராத்திரி"), "evening"],
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// "Kal main ghar pe nahi tha": here "kal" is yesterday. Skip the parts of a message about the past.
const PAST = words("was|were|wasn'?t|yesterday|tha|thi|aaya|aya|gaya|gayi", "था|थी|थे|आया|गया|गई", "நேற்று|வந்தார்|வந்தீர்");
const REJECTED_BEFORE = /(?:not|no|except)(?: in the| on| the)?\s+$/i; // not tomorrow
const REJECTED_AFTER = /^(?:க்கு|ல)?\s*(?:ko |mein |me |को |में )?(?:nahi|nahin|nhi|mat|not|नहीं|मत|வேண்டாம்|வேணாம்|முடியாது|இல்லை|இல்ல)(?![\p{L}\p{M}])/iu; // kal nahi

const DIFFERENT_WISHES: Signal[] = ["refuses_order", "wants_prepaid", "asks_human", "off_topic", "asks_order_details", "asks_discount", "abuse"];
const LONG = 15; // words

// Reads a message with word lists only: free, instant, and the text never leaves our server.
export function readWithRules(message: string): Understanding {
  const text = toAsciiDigits(message).replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
  const address = parseAddress(withoutTimes(text));
  const plain = text.replace(/[^\p{L}\p{M}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim(); // no punctuation

  const found = new Set<Signal>();
  for (const [signal, pattern] of Object.entries(PATTERNS) as [Signal, RegExp][]) {
    if (has(plain, pattern)) found.add(signal);
  }
  if (STOP_ALONE.test(plain) || has(plain, STOP_MESSAGES)) found.add("stop");
  if (/\d\s?(?:%|percent)|\d (?:rupees |rs )?(?:off|kam)(?!\w)/i.test(text)) found.add("asks_discount"); // "10% dedo"
  if (HELP_ALONE.test(plain)) found.add("asks_human");
  // "Message nahi chahiye" is about our messages, not about the parcel.
  if (found.has("stop")) for (const signal of ["refuses_order", "wants_order"] as const) found.delete(signal);
  // "nahi chahiye" contains "chahiye", and "don't cancel" contains "cancel": the longer phrase decides.
  if (found.has("wants_order") && found.has("refuses_order")) {
    found.delete(has(plain, NOT_CANCEL) ? "refuses_order" : "wants_order");
  }

  if (address) found.delete("off_topic");
  if (!found.has("wrong_address") && !address) {
    if (has(plain, NOT_RIGHT) || (NO_START.test(plain) && !YES.test(plain))) found.add("no");
    else if (YES.test(text)) found.add("yes");
  }

  // Dates and times come from the parts about the future, outside the address ("Sector 21", "near Sunday market").
  const future = text
    .split(/[,.!?;।\n]+/)
    .filter((part) => !has(part, PAST) && !(address?.landmark && part.includes(address.landmark)) && !(address && /\d/.test(part) && !hasTime(part)))
    .join(" , ")
    .replace(/.*/s, numberWordsToDigits);
  const days = found.has("off_topic") ? [] : pick(future, DAYS);
  const slots = pick(future, SLOTS);
  const date = readDate(future);
  const clock = slots.length === 0 ? readClock(future) : undefined;

  const day = date ?? (days.length === 1 ? days[0] : undefined);
  const slot = slots.length === 1 ? slots[0] : clock;
  const signals = [...found];
  const wants = signals.filter((signal) => DIFFERENT_WISHES.includes(signal));
  const length = plain.split(" ").length;
  return {
    signals,
    ...(day && { day }),
    ...(slot && { slot }),
    ...(address && { address }),
    language: detectLanguage(text),
    unsure:
      (signals.length === 0 && !day && !slot && !address) || // nothing recognised
      (days.length > 1 && !date) || slots.length > 1 || // "kal ya parso"
      (found.has("refuses_order") && !!(day || slot)) || // "don't want it tomorrow"
      wants.length > 1 || // "online payment karni hai, cod nahi chahiye"
      (found.has("yes") && has(plain, BUT)) ||
      (found.has("stop") && signals.length > 1),
    // "Tomorrow, once I am back from work": the day is clear, but the time was said in words we do not know.
    incomplete: !address && ((!!day !== !!slot && signals.length === 0 && length > 3) || length > LONG),
  };
}

const NOT_CANCEL = words(
  `${DONT} (?:cancel|return)|cancel mat`,
  "(?:रद्द|कैंसल|वापस) मत",
  "ரத்து செய்ய வேண்டாம்|ரத்து செய்யாதீர்கள்",
);

// Finds every option that is mentioned, except the ones turned down: "not morning, evening".
function pick<T>(text: string, options: [RegExp, T][]): T[] {
  let rest = text;
  const chosen = new Set<T>();
  for (const [pattern, value] of options) {
    rest = rest.replace(pattern, (match: string, position: number, whole: string) => {
      const rejected = REJECTED_BEFORE.test(whole.slice(0, position)) || REJECTED_AFTER.test(whole.slice(position + match.length));
      if (!rejected) chosen.add(value);
      return "#".repeat(match.length); // so "day after tomorrow" is not counted as "tomorrow" too
    });
  }
  return [...chosen];
}

// "Flat 302, Gandhi Road, 411021, kal shaam bhej dena": the last part is not address.
// "Come tomorrow evening to Flat 302": the first words are not address.
function withoutTimes(text: string): string {
  return text
    .split(/(?<=[,.!?;।\n])/) // keeps the punctuation
    .filter((part) => !hasTime(part) || looksLikeAddress(part) || has(part, ADDRESS_WORDS))
    .map((part) => (hasTime(part) ? part.replace(/^.*\b(?:to|at)\s+(?=\S.*\d)/i, "") : part))
    .join("");
}

function hasTime(text: string): boolean {
  return pick(text, DAYS).length + pick(text, SLOTS).length > 0 || readClock(text) !== undefined;
}

// "do baje" is 2 o'clock and "ஆறு மணி" is 6 o'clock.
const NUMBER_WORDS: [string, number][] = [
  ["ek|एक|ஒரு|ஒன்னு", 1], ["do|दो|இரண்டு|ரெண்டு", 2], ["teen|तीन|மூன்று|மூணு", 3], ["chaa?r|चार|நான்கு|நாலு", 4],
  ["paa?nch|पाँच|पांच|ஐந்து|அஞ்சு", 5], ["chh?e|chh?ah|छह|छः|छे|ஆறு", 6], ["saat|सात|ஏழு", 7], ["aath|आठ|எட்டு", 8],
  ["nau|नौ|ஒன்பது", 9], ["das|दस|பத்து", 10], ["gyarah|ग्यारह|பதினொரு", 11], ["baa?rah|बारह|பன்னிரண்டு|பன்னெண்டு", 12],
];

function numberWordsToDigits(text: string): string {
  return NUMBER_WORDS.reduce(
    (result, [names, value]) => result.replace(new RegExp(`(?<![\\p{L}\\p{M}])(?:${names})(?=\\s*(?:baje|din|बजे|दिन|மணி|நாள்))`, "giu"), String(value)),
    text,
  );
}

// "26 december", "26th", "26 tareekh", "26/12", or "2 din baad".
function readDate(text: string): DayRequest | undefined {
  const later = text.match(/(?<!\d)(\d)\s*(?:days? (?:later|after)|din (?:baad|ke baad)|दिन (?:बाद|के बाद)|நாள் கழி(?:த்து|ச்சு)|நாட்கள் கழித்து)/iu)
    ?? text.match(/(?:after|in) (\d) days?/i);
  if (later) return { offset: Number(later[1]) };

  const named = text.match(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS.join("|")})[a-z]*`, "i"));
  if (named) return { date: Number(named[1]), month: MONTHS.indexOf(named[2]!.toLowerCase()) + 1 };
  const slashed = text.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?!\d)/);
  if (slashed) return { date: Number(slashed[1]), month: Number(slashed[2]) };
  const alone = text.match(/(?<!\d)(\d{1,2})\s*(?:(?:st|nd|rd|th)(?![a-z]| half)|tareekh|tarikh|taareekh|तारीख|तारीख़|ஆம் தேதி|ம் தேதி|தேதி)/iu);
  return alone ? { date: Number(alone[1]) } : undefined;
}

// "after 5", "11 baje", "6 pm". Without am or pm we assume delivery hours, 8 AM to 8 PM.
function readClock(text: string): Slot | undefined {
  const match = text.match(/(?<!\d)(\d{1,2})(?::\d{2})?\s*(am|pm|baje|बजे|மணி|o'?clock|ke baad|के बाद)(?![a-z])/iu)
    ?? text.match(/\b(?:after|before|around|by|at)\s+(\d{1,2})(?!\d|(?:st|nd|rd|th| days?))()/i);
  if (!match) return undefined;
  let hour = Number(match[1]);
  if (hour < 1 || hour > 23) return undefined;
  const half = match[2]?.toLowerCase();
  if (half !== "am" && half !== "pm" && (hour === 8 || hour === 9)) return undefined; // "home after 8" can be either
  if (half === "pm" ? hour < 12 : half !== "am" && hour < 8) hour += 12;
  if (hour < 12) return "morning";
  return hour < 16 ? "afternoon" : "evening";
}
