-- 078: WhatsApp-only leads and WhatsApp opt-outs.
-- * leads.email becomes optional: a lead needs an email OR a phone number (phone_e164).
-- * leads get phone_e164 (normalised, "+<country><number>") and WhatsApp opt-in fields.
-- * global_blocklist takes type 'phone' and sources for WhatsApp opt-outs.
-- Email dispatch skips leads without an email (lib/email/supabase-dispatch.ts). Safe to run more than once.

alter table public.leads alter column email drop not null;

alter table public.leads
    add column if not exists phone_e164             text,
    add column if not exists whatsapp_opt_in_at     timestamptz,
    add column if not exists whatsapp_opt_in_source text;

alter table public.leads drop constraint if exists leads_email_or_phone_check;
alter table public.leads add constraint leads_email_or_phone_check
    check (email is not null or phone_e164 is not null) not valid;
alter table public.leads validate constraint leads_email_or_phone_check;

create index if not exists idx_leads_workspace_phone on public.leads (workspace_id, phone_e164) where phone_e164 is not null;
-- no duplicate WhatsApp-only leads in a workspace (leads with an email stay unique by email)
create unique index if not exists uq_leads_workspace_phone_no_email
    on public.leads (workspace_id, phone_e164) where email is null and phone_e164 is not null;

-- Keep phone_e164 in step with the free-text phone column on every insert/update
-- ("+..." kept, 10 digits taken as India (+91)), so every import path and CRM edit fills it.
create or replace function public.leads_normalize_phone_e164(p_phone text) returns text
language sql immutable set search_path = public, pg_temp as $$
    select case
        when d ~ '^\+[0-9]{8,15}$' then d
        when d ~ '^0?[0-9]{10}$' then '+91' || right(d, 10)
        when d ~ '^[0-9]{11,15}$' then '+' || d
        else null
    end
    from (select regexp_replace(regexp_replace(trim(coalesce(p_phone, '')), '^00', '+'), '[^0-9+]', '', 'g') as d) x
$$;

create or replace function public.trg_leads_phone_e164() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
    if new.phone is not null and (new.phone_e164 is null or (tg_op = 'UPDATE' and new.phone is distinct from old.phone and new.phone_e164 is not distinct from old.phone_e164)) then
        new.phone_e164 := coalesce(public.leads_normalize_phone_e164(new.phone), new.phone_e164);
    end if;
    return new;
end $$;

drop trigger if exists leads_phone_e164 on public.leads;
create trigger leads_phone_e164 before insert or update of phone, phone_e164 on public.leads
    for each row execute function public.trg_leads_phone_e164();

-- Backfill phone_e164 from the free-text phone column: "+..." kept, 10 digits taken as India (+91).
update public.leads set phone_e164 = public.leads_normalize_phone_e164(phone)
where phone is not null and phone_e164 is null;

-- global_blocklist: phone numbers (WhatsApp opt-outs)
alter table public.global_blocklist drop constraint if exists global_blocklist_type_check;
alter table public.global_blocklist add constraint global_blocklist_type_check
    check (type in ('email', 'domain', 'phone'));

alter table public.global_blocklist drop constraint if exists global_blocklist_source_check;
alter table public.global_blocklist add constraint global_blocklist_source_check
    check (source is null or source = any (array[
        'one_click_header'::text, 'body_link'::text, 'manual'::text, 'import'::text, 'reply_optout'::text,
        'whatsapp_keyword'::text, 'whatsapp_button'::text
    ]));
