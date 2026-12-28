-- WhatsApp chat list: one summary row per chat, kept by the database as messages arrive, so Conversations
-- can search, filter and sort every chat quickly. The app works without this (it reads the messages
-- instead, up to a limit). No message is changed or removed. Safe to run more than once.
-- It reads the shared channel_messages table (needs 20261221_whatsapp_connections.sql, which adds
-- its WhatsApp fields). Run it on a test database first.

create table if not exists public.whatsapp_chat_summaries (
    workspace_id    uuid not null references public.workspaces (id) on delete cascade,
    contact         text not null,
    contact_name    text,
    lead_id         uuid,
    connection_id   uuid,
    last_body       text,
    last_at         timestamptz not null,
    last_direction  text not null,
    last_status     text not null,
    last_inbound_at timestamptz,
    unanswered      int not null default 0,
    waiting_since   timestamptz,
    campaign_ids    uuid[] not null default '{}',
    primary key (workspace_id, contact)
);
create index if not exists whatsapp_chat_summaries_last_idx on public.whatsapp_chat_summaries (workspace_id, last_at desc, contact);
alter table public.whatsapp_chat_summaries enable row level security;
revoke all on public.whatsapp_chat_summaries from anon, authenticated;
grant all on public.whatsapp_chat_summaries to service_role;

-- what each summary row should say, read from the messages (lib/whatsapp/chat-list.ts does the same)
create or replace view public.whatsapp_chat_summary_source with (security_invoker = true) as
select
    workspace_id,
    contact,
    (array_agg(contact_name order by sent_at desc, id desc) filter (where coalesce(contact_name, '') <> ''))[1] as contact_name,
    (array_agg(lead_id order by sent_at desc, id desc) filter (where lead_id is not null))[1] as lead_id,
    (array_agg(connection_id order by sent_at desc, id desc) filter (where connection_id is not null))[1] as connection_id,
    (array_agg(left(body, 500) order by sent_at desc, id desc))[1] as last_body,
    max(sent_at) as last_at,
    (array_agg(direction order by sent_at desc, id desc))[1] as last_direction,
    (array_agg(status order by sent_at desc, id desc))[1] as last_status,
    max(sent_at) filter (where direction = 'inbound') as last_inbound_at,
    (count(*) filter (where direction = 'inbound' and sent_at > coalesce(last_out, '-infinity')))::int as unanswered,
    min(sent_at) filter (where direction = 'inbound' and sent_at > coalesce(last_out, '-infinity')) as waiting_since,
    coalesce(array_agg(distinct campaign_id) filter (where campaign_id is not null), '{}') as campaign_ids
from (
    select m.*, max(m.sent_at) filter (where m.direction = 'outbound') over (partition by m.workspace_id, m.contact) as last_out
    from public.channel_messages m
    where m.channel = 'whatsapp' and m.contact is not null
) x
group by workspace_id, contact;
revoke all on public.whatsapp_chat_summary_source from anon, authenticated;
grant select on public.whatsapp_chat_summary_source to service_role;

create or replace function public.whatsapp_refresh_chat_summary(p_workspace uuid, p_contact text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    -- two messages of one chat arriving together take turns, so neither is left out
    perform pg_advisory_xact_lock(hashtextextended(p_workspace::text || '|' || p_contact, 0));

    insert into public.whatsapp_chat_summaries
        (workspace_id, contact, contact_name, lead_id, connection_id, last_body, last_at, last_direction, last_status, last_inbound_at, unanswered, waiting_since, campaign_ids)
    select workspace_id, contact, contact_name, lead_id, connection_id, last_body, last_at, last_direction, last_status, last_inbound_at, unanswered, waiting_since, campaign_ids
    from public.whatsapp_chat_summary_source
    where workspace_id = p_workspace and contact = p_contact
    on conflict (workspace_id, contact) do update set
        contact_name = excluded.contact_name, lead_id = excluded.lead_id, connection_id = excluded.connection_id,
        last_body = excluded.last_body, last_at = excluded.last_at, last_direction = excluded.last_direction,
        last_status = excluded.last_status, last_inbound_at = excluded.last_inbound_at, unanswered = excluded.unanswered,
        waiting_since = excluded.waiting_since, campaign_ids = excluded.campaign_ids;

    if not found then
        delete from public.whatsapp_chat_summaries where workspace_id = p_workspace and contact = p_contact;
    end if;
end;
$$;
revoke all on function public.whatsapp_refresh_chat_summary(uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_refresh_chat_summary(uuid, text) to service_role;

create or replace function public.whatsapp_chat_summary_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    -- the list must never stop a message from being saved
    begin
        if tg_op <> 'INSERT' and old.channel = 'whatsapp' and old.contact is not null then
            perform public.whatsapp_refresh_chat_summary(old.workspace_id, old.contact);
        end if;
        if tg_op <> 'DELETE' and new.channel = 'whatsapp' and new.contact is not null then
            if tg_op = 'INSERT' then
                perform public.whatsapp_refresh_chat_summary(new.workspace_id, new.contact);
            elsif (new.workspace_id, new.contact, new.channel) is distinct from (old.workspace_id, old.contact, old.channel) then
                perform public.whatsapp_refresh_chat_summary(new.workspace_id, new.contact);
            end if;
        end if;
    exception when others then
        raise warning 'whatsapp chat summary not updated: %', sqlerrm;
    end;
    return null;
end;
$$;

drop trigger if exists whatsapp_chat_summary on public.channel_messages;
create trigger whatsapp_chat_summary
    after insert or delete or update of workspace_id, channel, contact, contact_name, lead_id, connection_id, campaign_id, direction, status, body, sent_at
    on public.channel_messages
    for each row execute function public.whatsapp_chat_summary_trigger();

-- fill it once from the messages already there
delete from public.whatsapp_chat_summaries s
where not exists (select 1 from public.channel_messages m where m.workspace_id = s.workspace_id and m.channel = 'whatsapp' and m.contact = s.contact);

insert into public.whatsapp_chat_summaries
    (workspace_id, contact, contact_name, lead_id, connection_id, last_body, last_at, last_direction, last_status, last_inbound_at, unanswered, waiting_since, campaign_ids)
select workspace_id, contact, contact_name, lead_id, connection_id, last_body, last_at, last_direction, last_status, last_inbound_at, unanswered, waiting_since, campaign_ids
from public.whatsapp_chat_summary_source
on conflict (workspace_id, contact) do update set
    contact_name = excluded.contact_name, lead_id = excluded.lead_id, connection_id = excluded.connection_id,
    last_body = excluded.last_body, last_at = excluded.last_at, last_direction = excluded.last_direction,
    last_status = excluded.last_status, last_inbound_at = excluded.last_inbound_at, unanswered = excluded.unanswered,
    waiting_since = excluded.waiting_since, campaign_ids = excluded.campaign_ids;

-- so the app sees the new table at once
notify pgrst, 'reload schema';
