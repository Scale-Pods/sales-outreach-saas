-- One row per AI model call, so spend can be shown per provider, feature and workspace.
-- key_owner: 'platform' = paid with ScalePods' own OpenAI / Claude keys, 'workspace' = the client's key.
-- No prompts, replies or lead details are stored: only the model, token counts and cost.
create table if not exists public.ai_usage_log (
    id                  uuid primary key default gen_random_uuid(),
    workspace_id        uuid references public.workspaces(id) on delete cascade,
    key_owner           text not null default 'platform' check (key_owner in ('platform', 'workspace')),
    provider            text not null,
    model               text not null,
    feature             text not null,
    input_tokens        int not null default 0,
    cached_input_tokens int not null default 0,
    output_tokens       int not null default 0,
    cost_usd            numeric(12, 6),          -- null = no list price known for the model
    call_id             text,                    -- the voice call that was analysed
    created_at          timestamptz not null default now()
);
create index if not exists idx_ai_usage_log_created on public.ai_usage_log (created_at desc);
create index if not exists idx_ai_usage_log_ws on public.ai_usage_log (workspace_id, created_at desc);

-- server only: no policies, so browsers can never read it
alter table public.ai_usage_log enable row level security;
