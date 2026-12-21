-- =====================================================================================
-- platform_settings: values that belong to the whole platform, not to one workspace.
-- First use: "maqsam.rates", the Maqsam rate card the ScalePods team uploads in the developer portal.
-- Server only (service role). Run once in the Supabase SQL editor. Safe to run again.
-- =====================================================================================
create table if not exists public.platform_settings (
    key        text primary key,
    value      jsonb not null,
    updated_by text,
    updated_at timestamptz not null default now()
);
alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;
