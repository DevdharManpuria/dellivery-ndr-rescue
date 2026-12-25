import { type KnownCustomer, maskPii } from "../pii.ts";
import type { AiReader, AiReading } from "./ai.ts";
import { readWithRules, type Understanding } from "./rules.ts";

export interface Reading extends Understanding {
  ai?: AiReading["usage"]; // set when an AI was used, so we can count the cost
}

interface Context {
  customer: KnownCustomer;
  question: string; // what we last asked, in a few words and without personal data
  expectsAddress: boolean;
}

// Rules first. An AI only sees messages the rules cannot read, and only after masking.
export async function understand(message: string, context: Context, ai: AiReader): Promise<Reading> {
  const rules = readWithRules(message);
  // A reply to "what is your address?" never goes to an AI: masking may miss an unusual address.
  if ((!rules.unsure && !rules.incomplete) || context.expectsAddress) return rules;

  const reading = await ai.read(maskPii(message, context.customer), context.question);
  if (!reading) return rules;
  const { usage, ...meaning } = reading;
  if (!rules.unsure) {
    // "Is the bank open tomorrow?": the AI sees that the day is not about the parcel.
    const isAboutParcel = meaning.day || meaning.slot || !meaning.signals.some((signal) => signal.startsWith("asks_") || signal === "off_topic");
    if (!isAboutParcel && rules.signals.length === 0) return { ...meaning, language: rules.language ?? meaning.language, unsure: false, ai: usage };
    // Otherwise the rules were right about what they found, and the AI only fills the gaps.
    return { ...meaning, ...rules, signals: rules.signals.length ? rules.signals : meaning.signals, ai: usage };
  }
  return {
    ...meaning,
    // The script on screen is a fact, so our own detection wins over the AI's.
    language: rules.language ?? meaning.language,
    ...(rules.address && { address: rules.address }), // the AI saw only [ADDRESS]
    unsure: meaning.signals.length === 0 && !meaning.day && !meaning.slot && !rules.address,
    ai: usage,
  };
}
