// Small helpers that both the chat page and the ops console use.

export const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

export function element(tag: string, text: string, className = ""): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text; // never as HTML: customers can type anything
  node.className = className;
  return node;
}

export function tappable(text: string, onTap: () => void): HTMLButtonElement {
  const button = element("button", text) as HTMLButtonElement;
  button.type = "button";
  button.addEventListener("click", onTap);
  return button;
}

const INDIA = { timeZone: "Asia/Kolkata" } as const;
export const clock = (at: string) => new Date(at).toLocaleTimeString("en-IN", { ...INDIA, hour: "numeric", minute: "2-digit" });
export const longDay = (at: string) => new Date(at).toLocaleDateString("en-IN", { ...INDIA, weekday: "long", day: "numeric", month: "long" }).replace(",", "");
export const shortDay = (at: string) => new Date(at).toLocaleDateString("en-IN", { ...INDIA, day: "numeric", month: "short" });

// The language code a browser and a screen reader understand.
export const htmlLang = (language: string) => (language === "hinglish" ? "hi-Latn" : language);
