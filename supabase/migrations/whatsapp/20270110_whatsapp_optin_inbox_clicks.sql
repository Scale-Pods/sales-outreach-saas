-- WhatsApp: opt-in records, the team inbox (assign, labels, notes, saved replies), chat files,
-- click counting on website buttons, and "only send this step if…" in campaigns.
-- Server access only (service role), like the other WhatsApp tables. The app keeps working without
-- these; the new features stay hidden or say this script is needed. Safe to run more than once.

-- 1. who agreed to get WhatsApp messages, and how (Meta asks for opt-in before a business writes first)
create table if not exists public.whatsapp_opt_ins (
    id                uuid primary key default gen_random_uuid(),
    workspace_id      uuid not null references public.workspaces (id) on delete cascade,
    phone             text not null,
    source            text not null,
    note              text,
    recorded_by_email text,
    opted_in_at       timestamptz not null default now(),
    unique (workspace_id, phone)
);
alter table public.whatsapp_opt_ins enable row level security;
revoke all on public.whatsapp_opt_ins from anon, authenticated;
grant all on public.whatsapp_opt_ins to service_role;

-- 2. team inbox
create table if not exists public.whatsapp_chats (
    workspace_id   uuid not null references public.workspaces (id) on delete cascade,
    contact        text not null,
    assigned_to    uuid,
    assigned_email text,
    labels         text[] not null default '{}',
    updated_at     timestamptz not null default now(),
    primary key (workspace_id, contact)
);
alter table public.whatsapp_chats enable row level security;
revoke all on public.whatsapp_chats from anon, authenticated;
grant all on public.whatsapp_chats to service_role;

create table if not exists public.whatsapp_notes (
    id           uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.workspaces (id) on delete cascade,
    contact      text not null,
    body         text not null,
    author_email text,
    created_at   timestamptz not null default now()
);
create index if not exists whatsapp_notes_contact_idx on public.whatsapp_notes (workspace_id, contact, created_at);
alter table public.whatsapp_notes enable row level security;
revoke all on public.whatsapp_notes from anon, authenticated;
grant all on public.whatsapp_notes to service_role;

create table if not exists public.whatsapp_saved_replies (
    id           uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.workspaces (id) on delete cascade,
    title        text not null,
    body         text not null,
    created_at   timestamptz not null default now()
);
create index if not exists whatsapp_saved_replies_ws_idx on public.whatsapp_saved_replies (workspace_id, title);
alter table public.whatsapp_saved_replies enable row level security;
revoke all on public.whatsapp_saved_replies from anon, authenticated;
grant all on public.whatsapp_saved_replies to service_role;

-- 3. files sent and received in chats (private; shown through short-lived links)
insert into storage.buckets (id, name, public)
values ('whatsapp-chat-media', 'whatsapp-chat-media', false)
on conflict (id) do nothing;

-- 4. click counting: where a template's counted button leads, and one short link per person and message
alter table public.whatsapp_templates add column if not exists tracked_links jsonb;

create table if not exists public.whatsapp_links (
    token            text primary key,
    workspace_id     uuid not null references public.workspaces (id) on delete cascade,
    url              text not null,
    contact          text,
    lead_id          uuid,
    campaign_id      uuid,
    campaign_lead_id uuid,
    step_order       int,
    clicks           int not null default 0,
    first_clicked_at timestamptz,
    last_clicked_at  timestamptz,
    created_at       timestamptz not null default now()
);
create index if not exists whatsapp_links_campaign_idx on public.whatsapp_links (campaign_id) where clicks > 0;
create index if not exists whatsapp_links_enrolment_idx on public.whatsapp_links (campaign_lead_id) where clicks > 0;
create index if not exists whatsapp_links_contact_idx on public.whatsapp_links (workspace_id, contact) where clicks > 0;
alter table public.whatsapp_links enable row level security;
revoke all on public.whatsapp_links from anon, authenticated;
grant all on public.whatsapp_links to service_role;

-- counts one opening of a link and says where it leads; counting is skipped for preview robots
create or replace function public.whatsapp_open_link(p_token text, p_count boolean default true)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    target text;
begin
    if p_count then
        update public.whatsapp_links
           set clicks = clicks + 1,
               first_clicked_at = coalesce(first_clicked_at, now()),
               last_clicked_at = now()
         where token = p_token
     returning url into target;
    else
        select url into target from public.whatsapp_links where token = p_token;
    end if;
    return target;
end;
$$;
revoke all on function public.whatsapp_open_link(text, boolean) from public, anon, authenticated;
grant execute on function public.whatsapp_open_link(text, boolean) to service_role;

-- 5. a follow-up that only goes to people who did or didn't read or click
alter table public.campaign_steps add column if not exists whatsapp_send_if text;
alter table public.campaign_steps drop constraint if exists campaign_steps_send_if_check;
alter table public.campaign_steps add constraint campaign_steps_send_if_check
    check (whatsapp_send_if is null or whatsapp_send_if in ('read', 'not_read', 'clicked', 'not_clicked'));
