-- The automated tests bring their own TMS key. Later messages carry only the conversation id,
-- so we keep the key, encrypted. Conversations of our own account have no row here.
create table tms_accounts (
  id         text primary key,                  -- fingerprint of the key
  sealed_key text not null,
  created_at timestamptz not null default now()
);
alter table conversations add column account_id text references tms_accounts (id);

-- Real customers only ever get round 1, so they still cannot be contacted twice for one failure.
-- The automated tests may start again on the same shipment, which opens round 2, 3 and so on.
alter table conversations add column round int not null default 1;
alter table conversations drop constraint conversations_ndr_id_key;
alter table conversations add unique (ndr_id, round);

-- A decision belongs to one conversation.
alter table tms_writes add column conversation_id uuid not null references conversations (id);
create index tms_writes_conversation on tms_writes (conversation_id, id);
drop index tms_writes_awb;
