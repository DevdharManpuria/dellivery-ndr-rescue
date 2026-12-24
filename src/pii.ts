// PII = personally identifiable information: names, phone numbers, addresses.
// Everything sent to an AI company or written to our logs goes through maskPii first.

export interface KnownCustomer {
  name: string;
  addressLine: string;
}

// Words that show up in addresses. One is not proof ("nobody was in the house"), so we want a second sign.
const ADDRESS_WORDS = anyOf(
  `flat|house|h\\.?no|plot|door|floor|block|wing|tower|building|bldg|apartments?|apts?|society|sector|phase|lane|street
  |road|rd|marg|nagar|colony|enclave|vihar|extension|layout|cross|gali|galli|mohalla|chowk|bazaa?r|makan|village|gaon
  |pin ?code|pin`,
  `मकान|घर नंबर|फ्लैट|प्लॉट|गली|सड़क|मार्ग|नगर|कॉलोनी|सेक्टर|मोहल्ला|अपार्टमेंट|बिल्डिंग|मंज़िल|मंजिल|पिनकोड|पिन कोड
  |தெரு|சாலை|நகர்|வீட்டு எண்|பிளாட்|அடுக்குமாடி|காலனி|மாடி|பின்கோடு`,
);

// Words that point at a place. One of these is enough.
const PLACE_WORDS = anyOf(
  "landmark|near|opposite|opp|behind|beside|next to|ke paa?s|ke saa?mne|ke pee?che",
  "के पास|के सामने|के पीछे|அருகில்|எதிரில்|பின்னால்",
);

const PINCODE = /(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/;

export function maskPii(text: string, customer?: KnownCustomer): string {
  let masked = toAsciiDigits(text)
    .replace(/[\w.+-]+@[\w.-]+/g, "[EMAIL]") // also catches UPI ids such as name@bank
    .replace(/\+?\d(?:[\s-]?\d){8,}/g, "[PHONE]"); // any number of 9 or more digits, spaced or not

  if (customer) {
    masked = replaceWord(masked, customer.addressLine, "[ADDRESS]");
    for (const part of customer.name.split(/\s+/)) {
      if (part.length >= 3) masked = replaceWord(masked, part, "[NAME]");
    }
  }
  masked = masked.replace(/(my name is|mera naam|मेरा नाम|என் பெயர்)\s+\S+(\s+\S+)?/gi, "$1 [NAME]");

  const sentences = masked.split(/(?<=[.!?।\n])\s+/);
  if (!sentences.some(looksLikeAddress)) return masked;
  // Once part of a message is an address, hide every sentence that could be more of it.
  return sentences
    .map((sentence) => (looksLikeAddress(sentence) || count(sentence, ADDRESS_WORDS) > 0 ? "[ADDRESS]" : sentence))
    .join(" ");
}

function looksLikeAddress(sentence: string): boolean {
  const words = count(sentence, ADDRESS_WORDS);
  return PINCODE.test(sentence) || count(sentence, PLACE_WORDS) > 0 || words >= 2 || (words === 1 && /\d/.test(sentence));
}

// Hindi and Tamil digits become 0-9, so one rule covers every script.
export function toAsciiDigits(text: string): string {
  return text.replace(/[०-९௦-௯]/g, (digit) => String((digit.codePointAt(0)! - 0x0966) % 0x80));
}

// Safe to use anywhere: error messages can contain customer data without us noticing.
export function logError(what: string, error: unknown): void {
  console.error(`${what}:`, maskPii(error instanceof Error ? error.message : String(error)));
}

// English words must match whole. Hindi and Tamil words may carry an ending, so only their start is checked.
function anyOf(english: string, indian: string): RegExp {
  const list = (words: string) => words.replace(/\n\s*/g, "");
  return new RegExp(`(?<![\\p{L}\\p{M}])(?:(?:${list(english)})(?![\\p{L}\\p{M}])|(?:${list(indian)}))`, "giu");
}

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function replaceWord(text: string, word: string, label: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"), label);
}
