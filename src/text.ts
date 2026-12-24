// Matches any of the given words, in Latin letters, Hindi or Tamil.
// Latin and Hindi words must match whole. Tamil adds endings to words, so only the start must match.
export function words(latin: string, hindi = "", tamil = ""): RegExp {
  const list = (part: string) => part.replace(/\s*\n\s*/g, "");
  const whole = [list(latin), list(hindi)].filter(Boolean).join("|");
  const start = tamil && `|(?:${list(tamil)})`;
  return new RegExp(`(?<![\\p{L}\\p{M}])(?:(?:${whole})(?![\\p{L}\\p{M}])${start})`, "giu");
}

export function has(text: string, pattern: RegExp): boolean {
  return text.search(pattern) >= 0;
}

export function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

// Hindi and Tamil digits become 0-9, so one rule covers every script.
export function toAsciiDigits(text: string): string {
  return text.replace(/[०-९௦-௯]/g, (digit) => String((digit.codePointAt(0)! - 0x0966) % 0x80));
}

export function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?।\n])\s+/);
}
