import type { DeskPage } from "../src/desk/api.ts";
import type { DeskConversation, DeskRow, View } from "../src/desk/conversations.ts";
import { describeEvent, EFFECT, inSentence, LANGUAGE, NOBODY, REASON, sentenceDay, SOURCE, statusOf, waitingFor } from "./desk-words.ts";
import { clock, element, find, htmlLang, longDay, shortDay } from "./shared.ts";

// The ops console. It asks the server for the list and the open conversation every few seconds and shows them.
// The address bar holds everything: which conversation is open, and the filters. So a link or a reload works.
const ASK_EVERY_MS = 4_000;
const PAGE = 50;

const signIn = find(".sign-in");
const desk = find(".desk");
const filters = find<HTMLFormElement>("#filters");
const search = find<HTMLInputElement>("[name=search]");
const rows = find(".rows");
const record = find(".record");
const messages = find(".messages");
const facts = find("#facts");
const answer = find(".answer");
const reply = find<HTMLTextAreaElement>("#reply");
const agree = find<HTMLDialogElement>(".agree");
const agreeForm = find<HTMLFormElement>("#agree");

let limit = PAGE;
let latest = 0; // the number of the newest request, so a slow old answer cannot replace a newer one
let timer: ReturnType<typeof setTimeout>;
let shownList = "";
let shownRecord = "";

const openRef = () => decodeURIComponent(location.pathname.split("/")[2] ?? "");

// ---- Asking the server

async function refresh(): Promise<void> {
  clearTimeout(timer);
  const mine = ++latest;
  const ref = openRef();
  try {
    const [page, conversation] = await Promise.all([
      call<DeskPage>(`/conversations?${new URLSearchParams({ ...chosen(), limit: String(limit) })}`),
      ref ? call<DeskConversation>(`/conversations/${encodeURIComponent(ref)}`).catch(whenUnknown) : undefined,
    ]);
    if (mine !== latest) return;
    const isFirst = desk.hidden;
    showDesk(page.viewer);
    showList(page);
    if (isFirst) showView(); // after the counts, because they make the row wider
    showRecord(conversation);
    find(".offline").textContent = "";
  } catch (error) {
    if (mine !== latest) return;
    if ((error as { status?: number }).status === 401) return showSignIn();
    find(".offline").textContent = "No connection. Trying again.";
  }
  timer = setTimeout(whenVisible, ASK_EVERY_MS);
}

function whenUnknown(error: { status?: number }): null {
  if (error.status === 404) return null;
  throw error;
}

// Nobody is looking at a hidden tab, so it does not ask the server.
function whenVisible(): void {
  if (document.hidden) document.addEventListener("visibilitychange", whenVisible, { once: true });
  else void refresh();
}

async function call<T>(path: string, method = "GET", body?: object): Promise<T> {
  const res = await fetch(`/api/desk${path}`, { method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  const answer = res.status === 204 ? undefined : await res.json();
  if (!res.ok) throw Object.assign(new Error(answer?.error), { status: res.status, canInsist: answer?.can_insist });
  return answer as T;
}

// ---- The list

function showList(page: DeskPage): void {
  const { view = "needs_person" } = chosen();
  const minute = Math.floor(Date.now() / 60_000); // "5 min" must keep counting
  const now = JSON.stringify([page, openRef(), minute]);
  if (now === shownList) return;
  shownList = now;

  for (const output of filters.querySelectorAll<HTMLOutputElement>("[data-count]")) output.value = String(page.counts[output.dataset.count as View]);
  const focused = document.activeElement?.closest<HTMLElement>("[data-ref]")?.dataset.ref;
  rows.replaceChildren(...page.rows.map(rowFor));
  if (focused) rows.querySelector<HTMLElement>(`[data-ref="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });

  const isFiltered = Object.keys(chosen()).some((name) => name !== "view");
  find(".nobody").textContent = page.rows.length ? "" : isFiltered ? "No conversation matches." : NOBODY[view as View];
  find(".clear").hidden = !isFiltered;
  find(".more").hidden = page.rows.length >= page.counts[view as View];
}

function rowFor(row: DeskRow): HTMLElement {
  const link = element("a", "", "row") as HTMLAnchorElement;
  link.href = `/desk/${encodeURIComponent(row.ref)}${location.search}`;
  link.dataset.ref = row.ref;
  if (row.ref === openRef()) link.setAttribute("aria-current", "true");

  const title = element("p", "", "title");
  title.append(element("b", row.name), element("span", [row.brand, SOURCE[row.source]].filter(Boolean).join(", ")), element("time", ago(row.at)));
  const status = element("p", statusOf(row), "status");
  status.dataset.status = row.is_waiting ? "needs_person" : row.status;
  const said = element("p", row.said ?? "Has not answered", row.said ? "said" : "silent");
  if (row.said) said.lang = htmlLang(row.language);
  link.append(title, status, said);

  const item = document.createElement("li");
  item.append(link);
  return item;
}

function ago(at: string): string {
  const minutes = Math.floor((Date.now() - Date.parse(at)) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)} h` : shortDay(at);
}

// ---- The open conversation. undefined: nothing is open. null: it does not exist.

function showRecord(chat: DeskConversation | null | undefined): void {
  record.classList.remove("loading");
  const now = JSON.stringify([openRef(), chat]);
  if (now === shownRecord) return;
  const isSame = shownRecord.startsWith(JSON.stringify([openRef()]).slice(0, -1) + ",");
  const isAtEnd = !isSame || messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
  shownRecord = now;

  desk.classList.toggle("has-record", openRef() !== "");
  find(".choose").textContent = chat === null ? "This conversation does not exist. Choose one from the list." : "Choose a conversation to read it.";
  find(".choose").hidden = !!chat;
  for (const part of [record.querySelector<HTMLElement>("header")!, messages, facts, answer]) part.hidden = !chat;
  document.title = chat ? `${chat.name}, NDR desk` : "NDR desk";
  if (!chat) return;

  find(".record h2").textContent = chat.name;
  const status = find(".record .status");
  status.textContent = statusOf(chat);
  status.dataset.status = chat.is_waiting ? "needs_person" : chat.status;

  showMessages(chat);
  showFacts(chat);
  showAnswer(chat);
  if (isAtEnd) messages.scrollTop = messages.scrollHeight;
  if (!isSame && !rows.checkVisibility()) find(".back").focus(); // on a phone the list is gone, and the focus with it
}

function showMessages(chat: DeskConversation): void {
  let lastDay = "";
  messages.lang = htmlLang(chat.language);
  messages.replaceChildren(
    ...chat.messages.flatMap(({ sender, text, at }) => {
      const day = longDay(at);
      const item = element("li", "", `message ${sender === "customer" ? "theirs" : "mine"}`);
      item.append(element("span", { customer: "Customer: ", agent: "Agent: ", human: "" }[sender], "visually-hidden"));
      if (sender === "human") item.append(element("b", "Desk"));
      item.append(element("p", text), element("time", clock(at)));
      const isNewDay = day !== lastDay;
      lastDay = day;
      return isNewDay ? [element("li", day, "day"), item] : [item];
    }),
  );
}

function showFacts(chat: DeskConversation): void {
  const hidden = "Hidden for guests";
  const list = {
    Phone: chat.phone ?? hidden,
    Address: chat.address ?? hidden,
    Parcel: `${chat.item} from ${chat.brand}`,
    Price: `₹${chat.amount.toLocaleString("en-IN")}, ${chat.payment === "COD" ? "cash on delivery" : chat.payment.toLowerCase()}`,
    "Courier said": chat.courier_remark ?? "Nothing",
    "Failed attempts": String(chat.attempt_no),
    Language: LANGUAGE[chat.language]!,
    "Shipment no.": chat.awb,
    ...(SOURCE[chat.source] && { Kind: SOURCE[chat.source]! }),
  };
  facts.querySelector("dl")!.replaceChildren(
    ...Object.entries(list).map(([name, value]) => {
      const line = document.createElement("div");
      line.append(element("dt", name), element("dd", value));
      return line;
    }),
  );
  find(".waiting").hidden = chat.waiting.length === 0;
  find(".waiting ul").replaceChildren(...chat.waiting.map((write) => element("li", waitingFor(write))));
  find(".timeline").replaceChildren(
    ...chat.events.map((event) => {
      const [what, detail] = describeEvent(event);
      const item = element("li", "");
      item.append(element("time", `${shortDay(event.at)}, ${clock(event.at)}`), element("b", what));
      if (detail) item.append(element("span", detail));
      return item;
    }),
  );
}

// ---- Answering instead of the agent

let shownAnswer = "";
let messageId = ""; // stays the same when the same message is sent again, so the customer gets it once
const drafts = new Map<string, string>(); // what we typed but did not send, for each chat

function showAnswer({ ref, handler, is_mine: isMine, blocked, status, times }: DeskConversation): void {
  // Only when something changed here, or the buttons would jump while somebody uses them.
  const now = JSON.stringify([ref, handler, isMine, blocked, status, times]);
  if (now === shownAnswer) return;
  shownAnswer = now;
  const [takeOverButton, form] = [find(".take-over"), find("#write")];
  find(".who p").textContent = blocked ?? (isMine ? "You are answering. The agent is silent." : handler ? `${handler} is answering.` : status === "needs_person" ? "Nobody is answering this chat." : "The agent is answering.");
  takeOverButton.hidden = isMine || blocked !== null;
  takeOverButton.textContent = handler ? `Take over from ${inSentence(handler)}` : "Take over this chat";
  form.hidden = find(".agree-button").hidden = find(".give-back").hidden = !isMine || blocked !== null;
  if (reply.dataset.ref !== ref) {
    reply.dataset.ref = ref;
    reply.value = drafts.get(ref) ?? "";
    messageId = "";
    explain("");
  }
  fitReply();
  if (agree.open && !isMine) agree.close();
  fillTimes(times);
}

function explain(text: string, canInsist = false): void {
  answer.querySelector(".problem")!.textContent = text;
  find(".insist").hidden = !canInsist;
}

// Does one step on the server, then shows the result. Gives false if the server said no.
async function act(step: string, body: object = {}, onProblem: (text: string, canInsist?: boolean) => void = explain): Promise<boolean> {
  const buttons = [...answer.querySelectorAll("button"), ...agree.querySelectorAll("button")];
  for (const button of buttons) button.disabled = true;
  try {
    await call(`/conversations/${encodeURIComponent(openRef())}/${step}`, "POST", body);
    onProblem("");
    return true;
  } catch (error) {
    const { status, message, canInsist } = error as Error & { status?: number; canInsist?: boolean };
    onProblem(status ? message : "Not saved: no connection. Try again.", canInsist);
    return false;
  } finally {
    for (const button of buttons) button.disabled = false;
    await refresh();
  }
}

async function send(isSure = false): Promise<void> {
  const text = reply.value.trim();
  if (!text) return;
  const ref = openRef();
  messageId ||= crypto.randomUUID();
  if (!(await act("messages", { text, client_id: messageId, is_sure: isSure }))) return;
  drafts.delete(ref);
  if (openRef() !== ref) return;
  messageId = "";
  reply.value = "";
  fitReply();
  reply.focus();
}

function fitReply(): void {
  reply.style.height = "auto";
  reply.style.height = `${reply.scrollHeight}px`;
}

find(".take-over").addEventListener("click", async () => {
  if (await act("take-over")) reply.focus();
});
find(".give-back").addEventListener("click", () => void act("give-back"));
find(".insist").addEventListener("click", () => void send(true));
find("#write").addEventListener("submit", (event) => {
  event.preventDefault();
  void send();
});
reply.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return; // isComposing: still picking a Hindi or Tamil letter
  event.preventDefault();
  if (!find<HTMLButtonElement>("#write button").disabled) void send();
});
reply.addEventListener("input", () => {
  drafts.set(openRef(), reply.value);
  messageId = ""; // other words are another message
  explain("");
  fitReply();
});

// ---- Saving what a person agreed with the customer

let slotsOf = new Map<string, string[]>();

function fillTimes(times: DeskConversation["times"]): void {
  slotsOf = new Map(times.map(({ date, slots }) => [date, slots]));
  const day = agreeForm.elements.namedItem("date") as HTMLSelectElement;
  const chosenDay = day.value;
  day.replaceChildren(...times.map(({ date }) => new Option(sentenceDay(date), date)));
  if (slotsOf.has(chosenDay)) day.value = chosenDay;
  fillSlots();
}

function fillSlots(): void {
  const slot = agreeForm.elements.namedItem("slot") as HTMLSelectElement;
  const chosenSlot = slot.value;
  const slots = slotsOf.get((agreeForm.elements.namedItem("date") as HTMLSelectElement).value) ?? [];
  slot.replaceChildren(...slots.map((name) => new Option(name, name)));
  if (slots.includes(chosenSlot)) slot.value = chosenSlot;
}

function showKind(): void {
  const { kind = "" } = Object.fromEntries(new FormData(agreeForm)) as Record<string, string>;
  for (const fields of agreeForm.querySelectorAll<HTMLFieldSetElement>("[data-kind]")) fields.hidden = fields.disabled = fields.dataset.kind !== kind;
  agreeForm.querySelector(".effect")!.textContent = EFFECT[kind] ?? "";
}

const explainAgreement = (text: string) => void (agreeForm.querySelector(".problem")!.textContent = text);

agreeForm.addEventListener("change", (event) => {
  explainAgreement("");
  if ((event.target as HTMLElement).matches("[name=date]")) fillSlots();
  if ((event.target as HTMLElement).matches("[name=kind]")) showKind();
});
find(".agree-button").addEventListener("click", () => {
  agreeForm.reset();
  explainAgreement("");
  fillSlots();
  showKind();
  agree.showModal();
});
find(".cancel").addEventListener("click", () => agree.close());
agree.addEventListener("click", (event) => event.target === agree && agree.close()); // a click next to the card
agreeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (await act("agreement", Object.fromEntries(new FormData(agreeForm)), explainAgreement)) agree.close();
});

// ---- Moving around

function goTo(ref: string): void {
  const before = openRef();
  if (ref === before) return;
  history.pushState(null, "", `/desk${ref && `/${encodeURIComponent(ref)}`}${location.search}`);
  onMove();
  if (!ref) rows.querySelector<HTMLElement>(`[data-ref="${CSS.escape(before)}"]`)?.focus(); // back to the same place in the list
}

function onMove(): void {
  record.classList.add("loading"); // never show the previous customer under the new name
  desk.classList.toggle("has-record", openRef() !== "");
  for (const link of rows.querySelectorAll<HTMLElement>("[data-ref]")) {
    if (link.dataset.ref === openRef()) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  if (facts.matches(":popover-open")) facts.hidePopover();
  void refresh();
}

const isPlainClick = (event: MouseEvent) => event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey; // the others open a new tab

rows.addEventListener("click", (event) => {
  const link = (event.target as Element).closest<HTMLElement>("[data-ref]");
  if (!link || !isPlainClick(event)) return;
  event.preventDefault();
  goTo(link.dataset.ref!);
});
find(".back").addEventListener("click", (event) => {
  if (!isPlainClick(event)) return;
  event.preventDefault();
  goTo("");
});
addEventListener("popstate", () => {
  readFilters();
  onMove();
});

// ---- Filters

// Only what differs from "show everything", so the address stays short.
function chosen(): Record<string, string> {
  return Object.fromEntries([...new FormData(filters)].map(([name, value]) => [name, String(value).trim()]).filter(([, value]) => value)) as Record<string, string>;
}

function readFilters(): void {
  const wanted = new URLSearchParams(location.search);
  filters.reset();
  for (const [name, value] of wanted) {
    const field = filters.elements.namedItem(name);
    if (field && "value" in field) field.value = value;
  }
  showView();
}

// On a phone the views are one long row, so bring the chosen one into sight.
function showView(): void {
  const chosenView = filters.querySelector<HTMLElement>("label:has(:checked)")!;
  const views = chosenView.parentElement!;
  views.scrollLeft = chosenView.offsetLeft - (views.clientWidth - chosenView.offsetWidth) / 2; // only this row, never the page
}

function onFilter(): void {
  limit = PAGE;
  history.replaceState(null, "", `${location.pathname}?${new URLSearchParams(chosen())}`);
  find(".list").scrollTop = 0;
  showView();
  void refresh();
}

let typing: ReturnType<typeof setTimeout>;
search.addEventListener("input", () => {
  clearTimeout(typing);
  typing = setTimeout(onFilter, 250); // not for every letter
});
filters.addEventListener("change", (event) => event.target !== search && onFilter());
filters.addEventListener("submit", (event) => event.preventDefault());
find(".clear").addEventListener("click", () => {
  const { view = "" } = chosen();
  filters.reset();
  (filters.elements.namedItem("view") as RadioNodeList).value = view;
  onFilter();
  search.focus();
});
find(".more").addEventListener("click", () => {
  limit += PAGE;
  void refresh();
});

for (const [name, words] of [["reason", REASON], ["language", LANGUAGE]] as const) {
  (filters.elements.namedItem(name) as HTMLSelectElement).append(...Object.entries(words).map(([value, text]) => new Option(text, value)));
}

// ---- Signing in and out

function showSignIn(): void {
  desk.hidden = true;
  signIn.hidden = false;
  shownList = shownRecord = "";
  rows.replaceChildren(); // nothing of a customer stays behind
  messages.replaceChildren();
  facts.querySelector("dl")!.replaceChildren();
  drafts.clear();
  reply.value = shownAnswer = "";
  if (agree.open) agree.close();
  document.title = "Sign in, NDR desk";
}

function showDesk({ name, role }: DeskPage["viewer"]): void {
  signIn.hidden = true;
  desk.hidden = false;
  find(".viewer").textContent = name;
  search.placeholder = role === "desk" ? "Name, phone, brand or shipment" : "First name, brand or shipment";
}

const card = find<HTMLFormElement>("#sign-in");
const problem = card.querySelector<HTMLElement>(".problem")!;

async function enter(button: HTMLButtonElement, body: object): Promise<void> {
  if (button.disabled) return;
  button.disabled = true;
  problem.textContent = "";
  try {
    await call("/session", "POST", body);
    card.reset();
    await refresh();
  } catch (error) {
    problem.textContent = (error as { status?: number }).status ? (error as Error).message : "We could not reach the server. Check your connection, then try again.";
  }
  button.disabled = false;
}

card.addEventListener("submit", (event) => {
  event.preventDefault();
  void enter(card.querySelector("button")!, Object.fromEntries(new FormData(card)));
});
const guest = find<HTMLButtonElement>(".guest");
guest.addEventListener("click", () => void enter(guest, { guest: true }));
find(".sign-out").addEventListener("click", async () => {
  await call("/session", "DELETE").catch(() => undefined);
  void refresh(); // the server says we are signed out, and then the card appears
});

readFilters();
void refresh();
