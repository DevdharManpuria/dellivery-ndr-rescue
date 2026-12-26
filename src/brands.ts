import type { Language } from "./agent/language.ts";

// What each brand decides about the agent that talks to its customers. A new day is always allowed.
export type Action = "address" | "pay_online" | "send_back";

export interface BrandRules {
  tone: "friendly" | "formal"; // how the agent opens the chat
  languages: Language[]; // it answers in the first one when the customer writes in another
  actions: Action[]; // what it may do alone. Everything else goes to the ops desk
}

const DEFAULT: BrandRules = {
  tone: "friendly",
  languages: ["en", "hinglish", "hi", "ta"],
  actions: ["address", "pay_online", "send_back"],
};

// Only what differs from the default. No brand has told us its wishes yet, so the tones are our own guess
// and nobody has limits. A brand that wants to decide about returns itself gets actions: ["address", "pay_online"].
const BRANDS: Record<string, Partial<BrandRules>> = {
  Wakefit: { tone: "formal" },
  "Lenskart Lite": { tone: "formal" },
};

export const brandRules = (brand: string): BrandRules => ({ ...DEFAULT, ...(Object.hasOwn(BRANDS, brand) ? BRANDS[brand] : {}) });
