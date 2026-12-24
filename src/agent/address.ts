import { count, has, sentencesOf, toAsciiDigits, words } from "../text.ts";

export interface AddressParts {
  line1?: string;
  landmark?: string;
  pincode?: string; // as typed, so it may be wrong: the caller must check it
}

// Words that show up in addresses. One is not proof ("nobody was in the house"), so we want a second sign.
export const ADDRESS_WORDS = words(
  `flat|house|h\\.?no|plot|door|floor|block|wing|tower|building|bldg|apartments?|apts?|society|sector|phase|lane|street
  |road|rd|marg|nagar|colony|enclave|vihar|extension|layout|cross|gali|galli|mohalla|chowk|bazaa?r|makan|village|gaon
  |pin ?code|pin`,
  "मकान|घर नंबर|फ्लैट|प्लॉट|गली|सड़क|मार्ग|नगर|कॉलोनी|सेक्टर|मोहल्ला|अपार्टमेंट|बिल्डिंग|मंज़िल|मंजिल|पिन ?कोड",
  "தெரு|சாலை|நகர்|வீட்டு எண்|பிளாட்|அடுக்குமாடி|காலனி|மாடி|பின்கோடு",
);

// Words that point at a place. One of these is enough.
const BEFORE_PLACE = "landmark|near|opposite|opp|behind|beside|next to"; // near SBI ATM
const AFTER_PLACE = "ke paa?s|ke saa?mne|ke pee?che|के पास|के सामने|के पीछे|அருகில்|எதிரில்|பின்னால்"; // SBI ATM ke paas
const PLACE_WORDS = words(`${BEFORE_PLACE}|${AFTER_PLACE}`);
const PINCODE = /(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/;

export function looksLikeAddress(sentence: string): boolean {
  const found = count(sentence, ADDRESS_WORDS);
  return PINCODE.test(sentence) || has(sentence, PLACE_WORDS) || found >= 2 || (found === 1 && /\d/.test(sentence));
}

// Reads the address on our own server, so it never has to go to an AI.
export function parseAddress(message: string): AddressParts | undefined {
  const text = toAsciiDigits(message)
    .replace(/\+?\d(?:[\s-]?\d){8,}/g, "") // a phone number is not part of the address
    .replace(/\b(h\.? ?no|no|opp|apt|st|rd)\./gi, "$1 "); // these dots do not end a sentence
  let rest = sentencesOf(text).filter(looksLikeAddress).join(", ").replace(/[.!?।]+(?=,|$)/g, "");
  if (!rest) return undefined;

  const take = (pattern: RegExp): string | undefined => {
    const match = rest.match(pattern);
    if (match) rest = rest.replace(match[0], ",");
    return match?.[1]?.trim();
  };

  // A labelled number is the pincode even if it has the wrong length: "pincode 41102".
  const pincode = (take(/(?:pin ?code|pin|पिन ?कोड|பின்கோடு)[^\d,]{0,6}(\d[\d ]{2,8}\d)/iu)
    ?? take(/(?<!\d)([1-9]\d{2}\s?\d{3})(?!\d)/)
    ?? take(/(?<=^|,)\s*(\d{5}|\d{7})\s*(?=,|$)/))?.replace(/ /g, "");

  let landmark = take(new RegExp(`(?<![\\p{L}\\p{M}])(?:${BEFORE_PLACE})(?![\\p{L}\\p{M}])(?: is)?[\\s:-]*([^,]+)`, "iu"))
    ?? take(new RegExp(`([^,]+?)\\s+(?:${AFTER_PLACE})(?![\\p{L}\\p{M}])[^,]*`, "iu"));
  landmark = landmark?.replace(new RegExp(`^(?:${BEFORE_PLACE})\\s+|\\s+(?:${AFTER_PLACE})$`, "giu"), "");

  const line1 = rest
    .split(",")
    .map((part) => part.trim().replace(OPENING, "").replace(/\s+/g, " ").replace(/[\s-]+$/, ""))
    .filter(Boolean)
    .join(", ");
  // "Sorry, 411021 hai" leaves only filler words behind. A real address has a number or an address word.
  const isReal = /\d/.test(line1) || has(line1, ADDRESS_WORDS);
  return { ...(isReal && { line1 }), ...(landmark && { landmark }), ...(pincode && { pincode }) };
}

const OPENING = new RegExp(
  "^(?:it is|it's|its|i live (?:at|in)|deliver (?:to|at)" +
    "|(?:(?:my|the|full|new|correct|right|sahi|mera|naya|pura) )*address(?: is| hai)?" +
    "|(?:सही |मेरा |नया |पूरा )*पता(?: है)?|(?:என் |சரியான |முழு )*முகவரி)(?![\\p{L}\\p{M}])[\\s:-]*",
  "iu",
);
