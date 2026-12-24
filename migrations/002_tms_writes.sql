-- Every change we want in the TMS is saved here first, then sent.
-- If we crash or lose the answer, the row is still here with its key, so we can safely send it again.
create table tms_writes (
  id              bigint generated always as identity primary key,
  idempotency_key text not null unique,         -- shipment : action : decision number
  awb             text not null,
  action          text not null check (action in ('reattempt', 'address', 'payment-mode', 'rto', 'opt-out')),
  body            jsonb not null,
  actor           text not null,                -- who decided: the agent or a human
  status          text not null default 'pending'
                  check (status in ('pending', 'saved', 'rejected', 'replaced')),
  created_at      timestamptz not null default now(),
  finished_at     timestamptz
);
create index tms_writes_awb on tms_writes (awb, id);
create index tms_writes_pending on tms_writes (created_at) where status = 'pending';
