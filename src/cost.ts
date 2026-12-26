// What a conversation would cost Dellivery at list prices. We pay nothing: the free plans cover our use.
// Checked in December 2026. Where sources disagreed we took the higher price.
const RUPEES_PER_DOLLAR = 95; // the rate was about 92
const WHATSAPP_MESSAGE = 0.145; // rupees, one utility message in India, before tax
const AI_INPUT = (0.33 * RUPEES_PER_DOLLAR) / 1_000_000; // rupees per token, for gpt-oss-120b on Groq
const AI_OUTPUT = (0.71 * RUPEES_PER_DOLLAR) / 1_000_000;

// What one returned parcel costs the brand, in rupees. From the client's brief.
export const RETURN_FREIGHT = { from: 150, to: 200 };

export interface Usage {
  messagesSent: number;
  inputTokens: number;
  outputTokens: number;
}

export function costInRupees({ messagesSent, inputTokens, outputTokens }: Usage): { messages: number; ai: number; total: number } {
  const messages = messagesSent * WHATSAPP_MESSAGE;
  const ai = inputTokens * AI_INPUT + outputTokens * AI_OUTPUT;
  return { messages, ai, total: messages + ai };
}
