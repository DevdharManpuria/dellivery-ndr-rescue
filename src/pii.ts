import { ADDRESS_WORDS, looksLikeAddress } from "./agent/address.ts";
import { has, sentencesOf, toAsciiDigits } from "./text.ts";

// PII = personally identifiable information: names, phone numbers, addresses.
// Everything sent to an AI company or written to our logs goes through maskPii first.

export interface KnownCustomer {
  name: string;
  addressLine: string;
}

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

  const sentences = sentencesOf(masked);
  if (!sentences.some(looksLikeAddress)) return masked;
  // Once part of a message is an address, hide every sentence that could be more of it.
  return sentences
    .map((sentence) => (looksLikeAddress(sentence) || has(sentence, ADDRESS_WORDS) ? "[ADDRESS]" : sentence))
    .join(" ");
}

// Safe to use anywhere: error messages can contain customer data without us noticing.
export function logError(what: string, error: unknown): void {
  console.error(`${what}:`, maskPii(error instanceof Error ? error.message : String(error)));
}

function replaceWord(text: string, word: string, label: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"), label);
}
