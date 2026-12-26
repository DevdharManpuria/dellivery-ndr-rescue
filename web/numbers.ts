import type { NumbersPage } from "../src/desk/api.ts";
import type { Status } from "../src/desk/conversations.ts";
import { countedText, duration, percent, REASON, RESULT, rulesText, rupees } from "./desk-words.ts";
import { element, find } from "./shared.ts";

// The numbers page. The server counts, this file only shows. Every bar has its number next to it.
const ASK_EVERY_MS = 15_000;
const COST_GOAL = 10; // rupees per rescue. In the kickoff call: above ten, finance wants to know why
const NO_DATA = "No data yet"; // not the same as zero

const page = find(".numbers");
const source = find<HTMLSelectElement>("[name=source]");
let latest = 0; // the number of the newest request, so a slow old answer cannot replace a newer one
let timer: ReturnType<typeof setTimeout>;

async function refresh(): Promise<void> {
  clearTimeout(timer);
  const mine = ++latest;
  try {
    const res = await fetch(`/api/desk/numbers?${new URLSearchParams({ source: source.value })}`);
    if (mine !== latest) return;
    if (res.status === 401) return location.replace("/desk"); // the sign-in card is there
    if (!res.ok) throw new Error(String(res.status));
    show(await res.json());
    find(".offline").textContent = "";
  } catch {
    if (mine !== latest) return;
    page.hidden = false;
    find(".offline").textContent = "No connection. Trying again.";
  }
  timer = setTimeout(whenVisible, ASK_EVERY_MS);
}

function whenVisible(): void {
  if (document.hidden) document.addEventListener("visibilitychange", whenVisible, { once: true });
  else void refresh();
}

function show(numbers: NumbersPage): void {
  const { viewer, contacted, answered, resolved, rescued, by_desk: byDesk, resolve_seconds: resolveSeconds, first_message: first, cost, freight } = numbers;
  page.hidden = false;
  find(".viewer").textContent = viewer.name;
  find(".counted").textContent = countedText(numbers.sources);

  find(".share").textContent = contacted ? percent(rescued, contacted) : "0";
  find(".meaning").textContent = contacted
    ? `${rescued} of ${contacted} customers we wrote to have a new delivery booked in the TMS.${byDesk ? ` The desk booked ${byDesk} of them.` : ""}`
    : "We have not written to anybody here yet.";
  for (const section of document.querySelectorAll<HTMLElement>("main > section:not(.headline)")) section.hidden = !contacted;
  fill(find(".headline dl"), [
    fact("Contacted", String(contacted), "Customers we wrote to"),
    fact("Replied", contacted ? `${answered} of ${contacted}` : NO_DATA, ""),
    fact("Resolved", contacted ? `${resolved} of ${contacted}` : NO_DATA, "A new delivery or a return is in the TMS"),
    fact("First message within 30 minutes", first.count ? `${first.within_30_minutes} of ${first.count}` : NO_DATA, "Only deliveries that failed after the agent started"),
    fact("Time to resolve", resolveSeconds === null ? NO_DATA : duration(resolveSeconds), `Middle value. The goal is under 2 hours.${numbers.sources.test ? " Automated tests answer within seconds." : ""}`),
    fact("Cost per rescue", cost.per_rescue === null ? NO_DATA : rupees(cost.per_rescue), `The goal is under ${rupees(COST_GOAL, 0)}`),
  ]);

  const groups = (Object.keys(RESULT) as Status[]).map((status) => ({ status, count: status === "rescued" ? rescued : (numbers.others[status] ?? 0) }));
  const largest = Math.max(1, ...groups.map(({ count }) => count));
  fill(find(".results tbody"), groups.map(({ status, count }) => {
    const line = row(RESULT[status], bar(count / largest, String(count)));
    line.dataset.status = status;
    return line;
  }));

  const shareOf = (part: number, whole: number) => bar(whole ? part / whole : 0, whole ? percent(part, whole) : "");
  const groupRow = (name: string, group: { contacted: number; answered: number; rescued: number }) => row(name, group.contacted, group.answered, group.rescued, shareOf(group.rescued, group.contacted));
  fill(find(".reasons tbody"), numbers.reasons.map((group) => groupRow(REASON[group.name] ?? group.name, group)));
  fill(find(".brands tbody"), numbers.brands.map((group) => {
    const line = groupRow(group.name, group);
    line.firstElementChild!.append(element("small", rulesText(group.rules)));
    return line;
  }));
  for (const table of [".reasons", ".brands"]) fill(find(`${table} tfoot`), [groupRow("Together", numbers)]);

  fill(find(".costs tbody"), [
    row(cost.sent ? `${cost.sent} messages, ${rupees(cost.messages / cost.sent, 3)} each` : "Messages", rupees(cost.messages)),
    row("AI, for messages the rules do not understand", rupees(cost.ai)),
    row("Together", rupees(cost.total)),
    row("For each customer we wrote to", cost.per_contact === null ? NO_DATA : rupees(cost.per_contact)),
    row("For each rescue, with everyone who was not rescued", cost.per_rescue === null ? NO_DATA : rupees(cost.per_rescue)),
    row("Return freight, if all rescued parcels had gone back", rescued ? `${rupees(freight.from, 0)} to ${rupees(freight.to, 0)}` : NO_DATA),
  ]);
}

const fill = (parent: HTMLElement, children: HTMLElement[]) => parent.replaceChildren(...children);

function fact(name: string, value: string, note: string): HTMLElement {
  const box = document.createElement("div");
  box.append(element("dt", name), element("dd", value));
  if (note) box.append(element("dd", note, "note"));
  return box;
}

function row(name: string, ...cells: (string | number | HTMLElement)[]): HTMLElement {
  const line = document.createElement("tr");
  const head = element("th", name) as HTMLTableCellElement;
  head.scope = "row";
  line.append(head, ...cells.map((cell) => {
    const box = element("td", cell instanceof HTMLElement ? "" : String(cell));
    if (cell instanceof HTMLElement) box.append(cell);
    return box;
  }));
  return line;
}

// The number is always written next to the bar, so the bar itself is only for the eye.
function bar(part: number, label: string): HTMLElement {
  const box = element("div", "", "measure");
  const track = element("span", "", "track");
  track.append(element("span", "", "filled"));
  box.style.setProperty("--part", String(part));
  box.append(track, element("span", label, "value"));
  return box;
}

source.value = new URLSearchParams(location.search).get("source") ?? "";
if (source.selectedIndex < 0) source.value = "";
source.addEventListener("change", () => {
  history.replaceState(null, "", source.value ? `/numbers?source=${source.value}` : "/numbers");
  void refresh();
});
find(".sign-out").addEventListener("click", async () => {
  await fetch("/api/desk/session", { method: "DELETE" }).catch(() => undefined);
  void refresh();
});
void refresh();
