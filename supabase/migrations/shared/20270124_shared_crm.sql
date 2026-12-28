-- One Sales CRM for email and WhatsApp.
-- * A deal can keep a phone number and the channel it came from. Existing deals are not changed:
--   their channel is worked out when they are shown.
-- * A workspace can switch off "create a deal when someone replies interested" (on by default).
--   Until this script has run, the app creates no deals by itself.
-- Voice tables are not touched. Safe to run more than once.

alter table public.crm_deals
    add column if not exists contact_phone  text,
    add column if not exists source_channel text;

alter table public.crm_deals drop constraint if exists crm_deals_source_channel_check;
alter table public.crm_deals add constraint crm_deals_source_channel_check
    check (source_channel is null or source_channel in ('email', 'whatsapp'));

create index if not exists idx_crm_deals_ws_phone
    on public.crm_deals (workspace_id, contact_phone) where contact_phone is not null;

alter table public.workspaces
    add column if not exists crm_auto_deals boolean not null default true;

notify pgrst, 'reload schema';
