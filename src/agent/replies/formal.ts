import type { Language } from "../language.ts";
import type { Replies } from "./index.ts";

// For brands with a formal tone: only the sentences that sound different. All others stay the same.
export const formal: Record<Language, Pick<Replies, "hello" | "reminder">> = {
  en: {
    hello: (name, brand) => `Dear ${name}, this is Dellivery. We are writing about your ${brand} order.`,
    reminder: (brand) => `This is a reminder about your ${brand} order.`,
  },
  hinglish: {
    hello: (name, brand) => `Namaste ${name} ji, hum Dellivery se hain. Yeh message aapke ${brand} order ke baare mein hai.`,
    reminder: (brand) => `Yeh aapke ${brand} order ke baare mein ek reminder hai.`,
  },
  hi: {
    hello: (name, brand) => `नमस्ते ${name} जी, हम Dellivery से हैं। यह मैसेज आपके ${brand} ऑर्डर के बारे में है।`,
    reminder: (brand) => `यह आपके ${brand} ऑर्डर के बारे में एक रिमाइंडर है।`,
  },
  ta: {
    hello: (name, brand) => `அன்புள்ள ${name}, நாங்கள் Dellivery. இந்த மெசேஜ் உங்கள் ${brand} ஆர்டர் பற்றியது.`,
    reminder: (brand) => `இது உங்கள் ${brand} ஆர்டர் பற்றிய நினைவூட்டல்.`,
  },
};
