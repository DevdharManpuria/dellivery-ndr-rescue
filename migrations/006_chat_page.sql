-- The chat page gives every message its own id. A message that is sent twice, because the first answer
-- got lost on a bad connection, is then saved and answered once.
alter table messages add column client_id uuid;
alter table messages add unique (conversation_id, client_id);

-- Practice orders made from the start page. They all share one phone number.
alter table ndrs add column is_demo boolean not null default false;
