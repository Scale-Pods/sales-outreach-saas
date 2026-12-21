-- WhatsApp AI replies that wait for a person, and who paused the AI for a contact.
--   whatsapp_ai_drafts: a reply the AI wrote that waits for approval ("Draft reply for approval" triggers,
--   or every reply while "approve first" is on), or one scheduled by a trigger's delay. One per inbound
--   message, so a retried webhook never drafts twice. Server access only.
--   contact_holds.created_by_email: shown as "Paused by …" in the conversation.
-- Safe to run more than once.
create table if not exists public.whatsapp_ai_drafts (
    id                 uuid primary key default gen_random_uuid(),
    workspace_id       uuid not null references public.workspaces (id) on delete cascade,
    contact            text not null,
    lead_id            uuid references public.leads (id) on delete set null,
    inbound_message_id uuid,
    trigger_id         text,
    trigger_name       text,
    action             text not null,
    body               text not null,
    status             text not null default 'pending' check (status in ('pending', 'scheduled', 'sent', 'dismissed', 'expired', 'failed')),
    send_at            timestamptz,
    decided_at         timestamptz,
    decided_by_email   text,
    error              text,
    created_at         timestamptz not null default now()
);
create unique index if not exists whatsapp_ai_drafts_inbound_uidx on public.whatsapp_ai_drafts (inbound_message_id) where inbound_message_id is not null;
create index if not exists whatsapp_ai_drafts_open_idx on public.whatsapp_ai_drafts (workspace_id, contact) where status in ('pending', 'scheduled');
create index if not exists whatsapp_ai_drafts_due_idx on public.whatsapp_ai_drafts (send_at) where status = 'scheduled';
alter table public.whatsapp_ai_drafts enable row level security;
revoke all on public.whatsapp_ai_drafts from anon, authenticated;
grant all on public.whatsapp_ai_drafts to service_role;
-- no policies: only the server (service role) reads and writes it

alter table public.contact_holds add column if not exists created_by_email text;
