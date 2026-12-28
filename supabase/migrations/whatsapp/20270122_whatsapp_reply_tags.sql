-- WhatsApp reply tags: the tag a teammate sets to correct a chat. Tags read from replies need no new
-- fields, so the app shows them without this; only changing a tag needs it.
-- Needs 20270110_whatsapp_optin_inbox_clicks.sql first (it makes whatsapp_chats). Safe to run more than once.

alter table public.whatsapp_chats add column if not exists reply_tag text;
alter table public.whatsapp_chats add column if not exists reply_tag_by text;
alter table public.whatsapp_chats add column if not exists reply_tag_at timestamptz;

alter table public.whatsapp_chats drop constraint if exists whatsapp_chats_reply_tag_check;
alter table public.whatsapp_chats add constraint whatsapp_chats_reply_tag_check check (
    reply_tag is null or reply_tag in ('interested', 'meeting_booked', 'question', 'objection', 'not_interested', 'wrong_person', 'out_of_office', 'automated', 'other')
);

-- so the app sees the new fields at once
notify pgrst, 'reload schema';
