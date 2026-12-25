-- One row per AI call, so we can work out what a rescued shipment costs.
create table ai_calls (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references conversations (id),
  model           text not null,
  input_tokens    int  not null,
  output_tokens   int  not null,
  created_at      timestamptz not null default now()
);
create index ai_calls_conversation on ai_calls (conversation_id);
