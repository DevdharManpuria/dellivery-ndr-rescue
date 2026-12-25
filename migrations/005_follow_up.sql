-- An NDR belongs to one TMS account, so the account is stored here and not on every conversation.
alter table ndrs add column account_id text references tms_accounts (id);  -- empty for our own account
update ndrs n set account_id = c.account_id from conversations c where c.ndr_id = n.ndr_id;
alter table conversations drop column account_id;

alter table conversations add column reminded_at timestamptz;              -- one reminder per conversation
create index ndrs_attempted_at on ndrs (attempted_at);
create index conversations_open on conversations (created_at) where outcome is null;
