import type { Db } from "./db.ts";

export type Actor = "tms" | "agent" | "customer" | "human" | "system";

export interface TimelineEvent {
  type: string;
  actor: Actor;
  detail: Record<string, unknown>;
  at: Date;
}

// `at` is for events that happened earlier, such as the failed delivery. Leave it out for "now".
export async function addEvent(
  db: Db,
  awb: string,
  event: { type: string; actor: Actor; detail?: Record<string, unknown>; at?: Date },
): Promise<void> {
  await db.query(
    "insert into events (awb, type, actor, detail, at) values ($1, $2, $3, $4, coalesce($5, now()))",
    [awb, event.type, event.actor, JSON.stringify(event.detail ?? {}), event.at?.toISOString() ?? null],
  );
}

export async function getTimeline(db: Db, awb: string): Promise<TimelineEvent[]> {
  const { rows } = await db.query<TimelineEvent>(
    "select type, actor, detail, at from events where awb = $1 order by at, id",
    [awb],
  );
  return rows;
}
