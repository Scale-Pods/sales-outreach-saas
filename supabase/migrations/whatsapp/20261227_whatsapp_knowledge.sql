-- Documents the WhatsApp AI may answer from, as plain text (the same approach as the email Reply
-- Agent's agent_knowledge_files): retrieval picks the passages each reply needs. Server access only.
-- Safe to run more than once.
create table if not exists public.whatsapp_knowledge_files (
    id             uuid primary key default gen_random_uuid(),
    workspace_id   uuid not null references public.workspaces (id) on delete cascade,
    filename       text not null,
    mime_type      text,
    size_bytes     integer not null default 0,
    extracted_text text not null,
    created_by     uuid,
    created_at     timestamptz not null default now()
);
create index if not exists whatsapp_knowledge_files_ws_idx on public.whatsapp_knowledge_files (workspace_id, created_at);
alter table public.whatsapp_knowledge_files enable row level security;
-- no policies: only the server (service role) reads and writes it
