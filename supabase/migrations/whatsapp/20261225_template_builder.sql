-- Template builder: a template's full layout (header, body, footer, buttons) and its header media.
-- The media sample lives in a private storage bucket and is attached to each send through a
-- short-lived link. Safe to run more than once.
alter table public.whatsapp_templates add column if not exists components jsonb;
alter table public.whatsapp_templates add column if not exists header_format text;
alter table public.whatsapp_templates add column if not exists header_media_path text;
alter table public.whatsapp_templates add column if not exists header_media_mime text;

insert into storage.buckets (id, name, public)
values ('whatsapp-media', 'whatsapp-media', false)
on conflict (id) do nothing;
