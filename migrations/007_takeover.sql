-- Who at the desk is answering this chat. Empty while the agent does it.
alter table conversations add column handler text;
