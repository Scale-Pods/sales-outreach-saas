-- Signed-in devices, and signing them out. Adds two tables and two functions; changes nothing that exists.
-- Server only: the app reads and writes these with the service role. Safe to run more than once.

create table if not exists public.app_sessions (
    id               uuid primary key,               -- the `sid` claim in the app's session cookie
    user_id          uuid not null references auth.users (id) on delete cascade,
    email            text not null,
    created_at       timestamptz not null default now(),
    last_seen_at     timestamptz not null default now(),
    expires_at       timestamptz not null,
    revoked_at       timestamptz,
    user_agent       text,
    ip               text,
    auth_session_ids uuid[] not null default '{}'    -- the Supabase Auth sessions opened for this sign-in
);
create index if not exists app_sessions_user_idx on public.app_sessions (user_id, last_seen_at desc) where revoked_at is null;

-- "Everything signed in before this moment is signed out", for one person or for everyone ('all'),
-- optionally keeping one session. Covers sign-ins made before app_sessions existed.
create table if not exists public.app_session_cutoffs (
    subject      text primary key,                   -- a user id, or 'all'
    not_before   timestamptz not null,
    keep_session uuid,
    set_by       text
);

alter table public.app_sessions enable row level security;
alter table public.app_session_cutoffs enable row level security;
revoke all on public.app_sessions, public.app_session_cutoffs from anon, authenticated;
grant all on public.app_sessions, public.app_session_cutoffs to service_role;

-- Is this signed cookie still good? Also notes when the device was last seen.
create or replace function public.app_session_ok(p_user uuid, p_session uuid, p_issued bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
    ended timestamptz;
begin
    if exists (
        select 1 from public.app_session_cutoffs c
        where c.subject in ('all', p_user::text)
          and p_issued <= floor(extract(epoch from c.not_before))
          and (p_session is null or c.keep_session is distinct from p_session)
          -- signing in again straight afterwards, within the same second, still works
          and not exists (
              select 1 from public.app_sessions s
              where s.id = p_session and s.user_id = p_user and s.created_at >= c.not_before
          )
    ) then
        return false;
    end if;
    if p_session is not null then
        select s.revoked_at into ended from public.app_sessions s where s.id = p_session and s.user_id = p_user;
        if ended is not null then
            return false;
        end if;
        update public.app_sessions set last_seen_at = now()
        where id = p_session and user_id = p_user and last_seen_at < now() - interval '5 minutes';
    end if;
    return true;
end $$;

-- Ends Supabase Auth sessions (their refresh tokens go with them).
--   p_user      one person, or null with p_everyone for all people
--   p_only      just these sessions
--   p_keep      every session except these
create or replace function public.end_auth_sessions(p_user uuid, p_only uuid[] default null, p_keep uuid[] default null, p_everyone boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare
    ended integer;
begin
    if p_user is null and not p_everyone then
        raise exception 'pick a person, or ask for everyone';
    end if;
    delete from auth.sessions s
    where (p_everyone or s.user_id = p_user)
      and (p_only is null or s.id = any (p_only))
      and (p_keep is null or not (s.id = any (p_keep)));
    get diagnostics ended = row_count;
    return ended;
end $$;

revoke all on function public.app_session_ok(uuid, uuid, bigint) from public, anon, authenticated;
revoke all on function public.end_auth_sessions(uuid, uuid[], uuid[], boolean) from public, anon, authenticated;
grant execute on function public.app_session_ok(uuid, uuid, bigint) to service_role;
grant execute on function public.end_auth_sessions(uuid, uuid[], uuid[], boolean) to service_role;
