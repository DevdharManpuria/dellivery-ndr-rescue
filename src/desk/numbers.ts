import { brandRules, type BrandRules } from "../brands.ts";
import { costInRupees, RETURN_FREIGHT, type Usage } from "../cost.ts";
import type { Db } from "../db.ts";
import { type Source, SOURCE_SQL, type Status, STATUS_SQL } from "./conversations.ts";

// How well the pilot works, for the head of operations. One row per conversation, counted here.

// Rescued: a new delivery is saved in the TMS. The same order can also need a person or have said STOP
// afterwards, but the courier still comes, so it stays rescued.
interface Row extends Usage {
  source: Source;
  reason_code: string;
  brand: string;
  result: Status;
  has_answered: boolean;
  is_by_desk: boolean; // a person made the booking
  resolve_seconds: number | null; // first message to the customer's yes
  contact_seconds: number | null; // failed delivery to first message. null: it failed before the agent existed
}

interface Group {
  name: string;
  contacted: number;
  answered: number;
  rescued: number;
}

export interface Numbers {
  sources: Record<Source, number>; // how many conversations of each kind are counted
  contacted: number;
  answered: number;
  resolved: number; // the TMS has a final decision: a new delivery or a return
  rescued: number;
  by_desk: number;
  others: Partial<Record<Status, number>>; // everyone we contacted and did not rescue
  reasons: Group[];
  brands: (Group & { rules: BrandRules })[];
  resolve_seconds: number | null; // the middle value
  first_message: { count: number; within_30_minutes: number };
  cost: { sent: number; messages: number; ai: number; total: number; per_rescue: number | null; per_contact: number | null };
  freight: { from: number; to: number }; // return freight the rescued orders would have cost
}

const CONTACT_GOAL_SECONDS = 30 * 60;

export async function countNumbers(db: Db, source: string): Promise<Numbers> {
  const { rows } = await db.query<Row>(
    `select ${SOURCE_SQL} as source, n.reason_code, n.brand,
       case decision.action when 'reattempt' then 'rescued' when 'rto' then 'returned' else ${STATUS_SQL} end as result,
       coalesce(decision.action = 'reattempt' and decision.actor = 'human', false) as is_by_desk,
       chat.has_answered, chat.sent as "messagesSent", ai.input as "inputTokens", ai.output as "outputTokens",
       extract(epoch from c.resolved_at - c.created_at)::float8 as resolve_seconds,
       case when n.attempted_at >= (select min(first.created_at) from conversations first)
         then extract(epoch from c.created_at - n.attempted_at)::float8 end as contact_seconds
     from conversations c join ndrs n using (ndr_id),
     lateral (select count(*) filter (where sender <> 'customer')::int as sent, count(*) filter (where sender = 'customer') > 0 as has_answered
       from messages where conversation_id = c.id) chat,
     lateral (select coalesce(sum(input_tokens), 0)::int as input, coalesce(sum(output_tokens), 0)::int as output
       from ai_calls where conversation_id = c.id) ai
     left join lateral (select action, actor from tms_writes
       where conversation_id = c.id and status = 'saved' and action in ('reattempt', 'rto') order by id desc limit 1) decision on true
     where chat.sent > 0 -- customers who said STOP before are never contacted
       and $1 in ('', ${SOURCE_SQL})`,
    [source],
  );
  return summarise(rows);
}

function summarise(rows: Row[]): Numbers {
  const rescued = rows.filter(isRescued);
  const sent = sum(rows, "messagesSent");
  const cost = costInRupees({ messagesSent: sent, inputTokens: sum(rows, "inputTokens"), outputTokens: sum(rows, "outputTokens") });
  const contactTimes = rows.map((row) => row.contact_seconds).filter((time) => time !== null);
  const resolved = rows.filter((row) => isRescued(row) || row.result === "returned");
  const resolveTimes = resolved.map((row) => row.resolve_seconds).filter((time) => time !== null);
  const bySource = countBy(rows, (row) => row.source);
  return {
    sources: { customer: bySource.customer ?? 0, practice: bySource.practice ?? 0, test: bySource.test ?? 0 },
    contacted: rows.length,
    answered: rows.filter((row) => row.has_answered).length,
    resolved: resolved.length,
    rescued: rescued.length,
    by_desk: rescued.filter((row) => row.is_by_desk).length,
    others: countBy(rows.filter((row) => !isRescued(row)), (row) => row.result),
    reasons: groupBy(rows, (row) => row.reason_code),
    brands: groupBy(rows, (row) => row.brand).map((group) => ({ ...group, rules: brandRules(group.name) })),
    resolve_seconds: median(resolveTimes),
    first_message: { count: contactTimes.length, within_30_minutes: contactTimes.filter((time) => time <= CONTACT_GOAL_SECONDS).length },
    // All messages count, also those to customers who never answered. Otherwise a rescue looks cheaper than it is.
    cost: { sent, ...cost, per_rescue: rescued.length ? cost.total / rescued.length : null, per_contact: rows.length ? cost.total / rows.length : null },
    freight: { from: rescued.length * RETURN_FREIGHT.from, to: rescued.length * RETURN_FREIGHT.to },
  };
}

const isRescued = (row: Row) => row.result === "rescued";
const sum = (rows: Row[], field: keyof Usage) => rows.reduce((total, row) => total + row[field], 0);

// Largest group first.
function groupBy(rows: Row[], nameOf: (row: Row) => string): Group[] {
  return Object.entries(Object.groupBy(rows, nameOf))
    .map(([name, group = []]) => ({ name, contacted: group.length, answered: group.filter((row) => row.has_answered).length, rescued: group.filter(isRescued).length }))
    .sort((a, b) => b.contacted - a.contacted || a.name.localeCompare(b.name));
}

function countBy<Key extends string>(rows: Row[], keyOf: (row: Row) => Key): Partial<Record<Key, number>> {
  const counts: Partial<Record<Key, number>> = {};
  for (const row of rows) counts[keyOf(row)] = (counts[keyOf(row)] ?? 0) + 1;
  return counts;
}

// The middle value. An average would be ruined by one customer who answers after two days.
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
