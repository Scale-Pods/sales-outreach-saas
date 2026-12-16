-- 055: indexes for hot email queries, and removal of exact duplicate indexes.
--
-- Added:
--  * Reply matching (supabase-reply-sync findMatchingSupabaseLead) looks up
--    campaign_leads by workspace + root_message_id / last_message_id for every
--    inbound email. Only workspace_id was indexed, so each reply scanned all of a
--    workspace's campaign leads.
--  * The dispatcher's per-campaign daily limit and campaign analytics count
--    messages by campaign + direction + received_at. messages had no campaign_id index.
--
-- Dropped (each is an exact copy of a unique index on the same columns, so it only
-- costs storage and write time):
--  * global_blocklist: idx_global_blocklist_lookup, idx_global_blocklist_ws_value
--    (same as global_blocklist_workspace_id_value_key)
--  * leads: idx_leads_workspace_email (same as leads_workspace_id_email_key)
--
-- On a large production table, prefer running the CREATE INDEX statements with
-- CONCURRENTLY outside a transaction (one at a time) to avoid blocking writes.

create index if not exists idx_campaign_leads_ws_root_message
  on public.campaign_leads (workspace_id, root_message_id)
  where root_message_id is not null;

create index if not exists idx_campaign_leads_ws_last_message
  on public.campaign_leads (workspace_id, last_message_id)
  where last_message_id is not null;

create index if not exists idx_messages_campaign_direction_received
  on public.messages (campaign_id, direction, received_at desc)
  where campaign_id is not null;

drop index if exists public.idx_global_blocklist_lookup;
drop index if exists public.idx_global_blocklist_ws_value;
drop index if exists public.idx_leads_workspace_email;
