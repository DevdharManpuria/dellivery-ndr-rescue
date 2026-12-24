-- One row per failed delivery (NDR) received from the TMS.
create table ndrs (
  ndr_id             text primary key,          -- the same event can arrive twice; this blocks duplicates
  awb                text not null,             -- shipment number
  brand              text not null,
  reason_code        text not null,
  courier_remark     text,
  attempt_no         int  not null,
  attempted_at       timestamptz not null,
  payment_mode       text not null,
  cod_amount         int  not null,
  customer_name      text not null,
  customer_phone     text not null,
  preferred_language text,                      -- empty for about a third of customers
  address            jsonb not null,
  items              jsonb not null,
  received_at        timestamptz not null default now()
);
create index ndrs_awb on ndrs (awb);

-- One conversation per NDR. "unique" means a customer can never be contacted twice for one failure.
create table conversations (
  id          uuid primary key default gen_random_uuid(),
  ndr_id      text not null unique references ndrs (ndr_id),
  language    text not null,
  state       text not null,                    -- where we are in the flow
  data        jsonb not null default '{}',      -- what we have collected so far
  outcome     text,                             -- empty until the conversation is finished
  handled_by  text not null default 'agent' check (handled_by in ('agent', 'human')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);

create table messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references conversations (id),
  sender          text not null check (sender in ('customer', 'agent', 'human')),
  text            text not null,
  created_at      timestamptz not null default now()
);
create index messages_conversation on messages (conversation_id, id);

-- The timeline: everything that happened to a shipment. Rows are only added, never changed.
create table events (
  id     bigint generated always as identity primary key,
  awb    text not null,
  type   text not null,
  actor  text not null check (actor in ('tms', 'agent', 'customer', 'human', 'system')),
  detail jsonb not null default '{}',
  at     timestamptz not null default now()
);
create index events_awb on events (awb, at, id);

-- Customers who said STOP. Kept by phone, because the TMS only records it for one shipment.
create table opt_outs (
  phone      text primary key,
  awb        text not null,                     -- the shipment they said STOP on
  created_at timestamptz not null default now()
);
