-- WhatsApp no longer uses n8n: AI replies, statuses and opt-outs all run in the sales app.
-- The old "n8n automation" settings tab saved webhook URLs and a signing secret in plain text in
-- workspace_settings (key "whatsapp.automation"). This removes those rows. Safe to run more than once.
delete from public.workspace_settings where key = 'whatsapp.automation';
