import type { ChatView } from "../src/chat-api.ts";

// The customer's chat page. The server decides everything. This file only shows and sends messages.
type Message = ChatView["messages"][number];

const ASK_EVERY_MS = 3_000; // for reminders and answers from a person

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const list = find<HTMLOListElement>(".messages");
const buttons = find(".buttons");
const composer = find<HTMLFormElement>(".composer");
const input = find<HTMLTextAreaElement>("#text");
const problem = find(".reply .problem");
const orderCard = find("#order");

const api = `/api/chat/${location.pathname.split("/")[2]}`;
const waiting = new Map<string, HTMLElement>(); // our own messages that the server does not have yet
let lastId = 0;
let lastDay = "";
let sending: Promise<void> = Promise.resolve(); // one message at a time, so they arrive in order
let inFlight = 0;
let isAtEnd = true;

const typing = document.createElement("li");
typing.className = "message theirs typing";
typing.innerHTML = `<span class="visually-hidden">Dellivery is typing</span><i></i><i></i><i></i>`;

// ---- Showing

function show(view: ChatView): void {
  const isFirst = lastId === 0;
  for (const message of view.messages) {
    if (message.id <= lastId) continue; // two answers can bring the same message
    lastId = message.id;
    const mine = message.client_id ? waiting.get(message.client_id) : undefined;
    if (mine) {
      waiting.delete(message.client_id!);
      setStatus(mine, "Sent");
    } else {
      addDay(message.at);
      list.insertBefore(bubble(message, isFirst), waiting.values().next().value ?? null);
    }
    if (message.sender !== "customer") for (const sent of list.querySelectorAll<HTMLElement>("[data-status=Sent]")) setStatus(sent, "Read");
  }
  list.lang = view.language === "hinglish" ? "hi-Latn" : view.language;
  find(".about").textContent = `Your ${view.brand} order`;
  if (waiting.size === 0) showButtons(view.buttons);
  if (view.demo) showOrder(view.demo);
  if (isAtEnd) scrollToEnd();
}

function bubble({ sender, text, at }: Pick<Message, "sender" | "text" | "at">, isOld = false): HTMLElement {
  const item = document.createElement("li");
  item.className = `message ${sender === "customer" ? "mine" : "theirs"}${isOld ? "" : " new"}`;
  if (sender === "human") item.append(element("b", "Dellivery team"));
  item.append(element("p", text), element("time", clock(at)));
  return item;
}

function setStatus(item: HTMLElement, status: "Sending" | "Sent" | "Read"): void {
  item.dataset.status = status;
  item.querySelector("time")!.setAttribute("aria-label", `${item.querySelector("time")!.textContent}, ${status.toLowerCase()}`);
}

function addDay(at: string): void {
  const day = new Date(at).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }).replace(",", "");
  if (day === lastDay) return;
  lastDay = day;
  list.insertBefore(element("li", day, "day"), waiting.values().next().value ?? null);
}

function showButtons(texts: string[]): void {
  const isSame = [...buttons.children].map((child) => child.textContent).join() === texts.join();
  if (!isSame) buttons.replaceChildren(...texts.map((text) => tappable(text, () => send(text))));
}

function showOrder(demo: NonNullable<ChatView["demo"]>): void {
  if (!orderCard.hidden) return;
  const { item, address } = demo;
  const values: Record<string, string> = { item, address, name: demo.name.split(" ")[0]!, amount: `₹${demo.amount.toLocaleString("en-IN")}` };
  for (const field of orderCard.querySelectorAll<HTMLElement>("[data-order]")) field.textContent = values[field.dataset.order!] ?? "";
  find(".tries").replaceChildren(
    ...demo.tries.map(({ label, text }) => {
      const item = document.createElement("li");
      const button = tappable(label, () => {
        input.value = text;
        fitInput();
        if (orderCard.matches(":popover-open")) orderCard.hidePopover();
        input.focus();
      });
      button.append(element("span", text));
      item.append(button);
      return item;
    }),
  );
  orderCard.hidden = false;
  find(".order-button").hidden = false;
}

// ---- Sending

function send(text: string): void {
  const clientId = crypto.randomUUID();
  const at = new Date().toISOString();
  addDay(at);
  const item = bubble({ sender: "customer", text, at });
  setStatus(item, "Sending");
  waiting.set(clientId, item);
  list.append(item);
  buttons.replaceChildren();
  scrollToEnd();
  sending = sending.then(() => deliver(clientId, text, item));
}

async function deliver(clientId: string, text: string, item: HTMLElement): Promise<void> {
  inFlight++;
  const slow = setTimeout(() => (list.append(typing), scrollToEnd()), 400); // a quick answer needs no dots
  try {
    show(await call(`/messages?after=${lastId}`, { text, client_id: clientId }));
  } catch {
    // Sending again uses the same id, so the server never handles one message twice.
    const again = tappable("Not sent. Try again", () => {
      again.remove();
      sending = sending.then(() => deliver(clientId, text, item));
    });
    again.className = "retry";
    if (waiting.has(clientId)) item.append(again);
  } finally {
    clearTimeout(slow);
    typing.remove();
    inFlight--;
  }
}

async function call(path: string, body?: object): Promise<ChatView> {
  const res = await fetch(api + path, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw Object.assign(new Error(`Answered ${res.status}`), { status: res.status });
  return (await res.json()) as ChatView;
}

// ---- New messages from the other side

async function refresh(): Promise<void> {
  try {
    show(await call(`?after=${lastId}`));
    problem.textContent = "";
  } catch (error) {
    const isWrongLink = (error as { status?: number }).status === 404;
    problem.textContent = isWrongLink ? "This chat does not exist. Check the link." : "No connection. New messages will show when you are back online.";
    if (isWrongLink) {
      composer.remove();
      return document.body.classList.add("ready");
    }
  }
  document.body.classList.add("ready");
  setTimeout(whenVisible, ASK_EVERY_MS);
}

// Nobody is looking at a hidden tab, so it does not ask the server.
function whenVisible(): void {
  if (document.hidden) document.addEventListener("visibilitychange", whenVisible, { once: true });
  else if (inFlight > 0) setTimeout(whenVisible, ASK_EVERY_MS); // the answer to our message brings the news
  else void refresh();
}

// ---- The message box

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  fitInput();
  send(text);
});
input.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return; // isComposing: still picking a Hindi or Tamil letter
  event.preventDefault();
  composer.requestSubmit();
});
input.addEventListener("input", fitInput);

function fitInput(): void {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}

// ---- Small helpers

function element(tag: string, text: string, className = ""): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text; // never as HTML: customers can type anything
  node.className = className;
  return node;
}

function tappable(text: string, onTap: () => void): HTMLButtonElement {
  const button = element("button", text) as HTMLButtonElement;
  button.type = "button";
  button.addEventListener("click", onTap);
  return button;
}

function clock(at: string): string {
  return new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

// ---- Staying at the newest message, unless the customer scrolled up to read

function scrollToEnd(): void {
  list.scrollTop = list.scrollHeight;
}
list.addEventListener("scroll", () => (isAtEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 80));
// The list gets shorter when the phone's keyboard opens or buttons appear.
new ResizeObserver(() => isAtEnd && scrollToEnd()).observe(list);

void refresh();
