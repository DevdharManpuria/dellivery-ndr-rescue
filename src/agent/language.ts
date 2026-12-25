import { has, words } from "../text.ts";

export type Language = "en" | "hi" | "hinglish" | "ta";

// Common words only. "do", "main" and "to" are left out because they are English words too.
const HINGLISH = words(
  `hai|hain|haan|nahi|nahin|nhi|kal|parso|parson|aaj|subah|shaam|sham|dopahar|raat|chahiye|chaiye|karo|kardo|kar|karna
  |bhej|bhejo|bhejna|mat|mera|meri|mere|mujhe|main ghar|aap|tum|kya|kyun|kaun|kaunsa|kab|kitna|kitne|ghar|galat|sahi
  |theek|thik|wapas|abhi|baad|baje|hoon|hun|raha|rahi|tha|thi|bhai|bhaiya|ji|mein|ko|ke|ki|ka|se|yaar|batao|do na|lunga|lungi
  |agar|toh|milega|milegi|karunga|karungi|karenge|doge|dedo|dena|kuch|koi|hoga|hogi|jao|aao|aana|aaunga|wala|wali|bolo`,
);
const ROMAN_TAMIL = words("naalai|naalaikku|nalaiku|kaalai|maalai|venum|vendum|vendam|vendaam|illai|aama|enna|epdi|anuppu|anuppunga");
const ENGLISH = words(
  `the|is|it|i|my|me|you|your|please|want|deliver|delivery|address|wrong|come|tomorrow|today|evening|morning|afternoon
  |order|ordered|never|not|what|when|who|can|will|send|cancel|return|correct|yes|sorry|this|that|after|near|day`,
);

// Gives undefined for text that fits any language, such as "STOP", "ok" or a pincode.
export function detectLanguage(text: string): Language | undefined {
  if (/\p{Script=Tamil}/u.test(text)) return "ta";
  if (/\p{Script=Devanagari}/u.test(text)) return "hi";
  if (has(text, ROMAN_TAMIL)) return "ta";
  if (has(text, HINGLISH)) return "hinglish";
  return has(text, ENGLISH) ? "en" : undefined;
}
