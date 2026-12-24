-- Keeps the rest of Meta's description of a template beside its layout: how variables are written
-- (POSITIONAL or NAMED), the template type, and the delivery time limit. The app works without these
-- columns and fills them on the next status check once they exist. Safe to run more than once.
alter table public.whatsapp_templates add column if not exists parameter_format text;
alter table public.whatsapp_templates add column if not exists sub_category text;
alter table public.whatsapp_templates add column if not exists message_send_ttl_seconds integer;
-- Which lead field or upload column fills each variable, chosen in the template editor and offered
-- again when the template is picked for a campaign.
alter table public.whatsapp_templates add column if not exists variable_bindings jsonb;
