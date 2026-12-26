import type { Language } from "../language.ts";
import type { BrandRules } from "../../brands.ts";
import { en } from "./en.ts";
import { formal } from "./formal.ts";
import { hi } from "./hi.ts";
import { hinglish } from "./hinglish.ts";
import { ta } from "./ta.ts";

// Every sentence the agent can send is written by us. No AI writes to customers, so no AI can
// promise a refund by mistake. The type makes sure no language misses a sentence.
export type Replies = typeof en;

export const replies: Record<Language, Replies> = { en, hinglish, hi, ta };

export const wordsFor = (language: Language, { tone }: BrandRules): Replies => (tone === "formal" ? { ...replies[language], ...formal[language] } : replies[language]);

const LOCALES: Record<Language, string> = { en: "en-IN", hinglish: "en-IN", hi: "hi-IN", ta: "ta-IN" };

// Always the full date, never "tomorrow": a message read a day later must still be right.
export function dayName(date: string, language: Language): string {
  const format = new Intl.DateTimeFormat(LOCALES[language], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return format.format(new Date(date)).replace(",", ""); // no comma, because days also appear in lists
}

export function rupees(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}

// ["morning", "evening"] -> "morning or evening"
export function choices(options: string[], or: string): string {
  return options.length < 2 ? options.join("") : options.slice(0, -1).join(", ") + or + options.at(-1);
}
