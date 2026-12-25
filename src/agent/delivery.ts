import type { Slot } from "../tms/write-back.ts";
import type { DayRequest } from "./rules.ts";

// Dellivery's rules: today to 3 days ahead, never on Sunday, and only slots that have not started.
const MAX_DAYS_AHEAD = 3;
const SLOT_STARTS: Record<Slot, number> = { morning: 9, afternoon: 12, evening: 16 }; // hours, Indian time

export type DayProblem = "past" | "too_far" | "sunday" | "today_is_over";

export interface DayCheck {
  date: string; // what the customer asked for, as YYYY-MM-DD
  problem?: DayProblem;
  instead?: string; // the nearest day we can offer, when there is a problem
}

// Takes what the customer said, or a date we already have, which may be out of date by now.
export function checkDay(request: DayRequest | string, now: Date): DayCheck | undefined {
  const date = typeof request === "string" ? request : toDate(request, now);
  if (!date) return undefined; // not a real date, such as 31 February
  const problem = findProblem(date, now);
  return problem ? { date, problem, instead: nearestOpenDay(date, now) } : { date };
}

export function openDays(now: Date): string[] {
  const days = Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => addDays(today(now), i));
  return days.filter((date) => !findProblem(date, now));
}

// The slots that can still be booked on a day. For today, that leaves out the ones already started.
export function openSlots(date: string, now: Date): Slot[] {
  const slots = Object.keys(SLOT_STARTS) as Slot[];
  if (date !== today(now)) return slots;
  return slots.filter((slot) => SLOT_STARTS[slot] > hourInIndia(now));
}

export function hourInIndia(now: Date): number {
  return inIndia(now).getUTCHours();
}

export function today(now: Date): string {
  return inIndia(now).toISOString().slice(0, 10);
}

export function weekdayOf(date: string): number {
  return new Date(date).getUTCDay();
}

function findProblem(date: string, now: Date): DayProblem | undefined {
  if (date < today(now)) return "past";
  if (date > addDays(today(now), MAX_DAYS_AHEAD)) return "too_far";
  if (weekdayOf(date) === 0) return "sunday";
  if (openSlots(date, now).length === 0) return "today_is_over";
  return undefined;
}

// Closest to what they asked for. If two days are equally close, the later one.
function nearestOpenDay(wanted: string, now: Date): string {
  const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(wanted));
  return openDays(now)
    .sort((a, b) => distance(a) - distance(b) || b.localeCompare(a))[0]!; // never empty: only one Sunday in 4 days
}

function toDate(request: DayRequest, now: Date): string | undefined {
  const start = today(now);
  if ("offset" in request) return addDays(start, request.offset);
  if ("weekday" in request) return addDays(start, (request.weekday - weekdayOf(start) + 7) % 7); // the next one, or today

  const [year, month] = start.split("-").map(Number) as [number, number];
  if (request.month) {
    // In late December, "2 January" is next year.
    const thisYear = realDate(year, request.month, request.date);
    return thisYear && thisYear < start && month - request.month > 6 ? realDate(year + 1, request.month, request.date) : thisYear;
  }
  // "26 tareekh" without a month: the next 26th.
  const thisMonth = realDate(year, month, request.date);
  if (thisMonth && thisMonth >= start) return thisMonth;
  return month === 12 ? realDate(year + 1, 1, request.date) : realDate(year, month + 1, request.date);
}

function realDate(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : undefined;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
}

// The server runs on UTC. Shifting by 5:30 lets the UTC functions read Indian date and time.
function inIndia(now: Date): Date {
  return new Date(now.getTime() + 5.5 * 3_600_000);
}
