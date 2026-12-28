-- MADE-UP contacts and deals for checking the one Sales CRM. FOR A TEST DATABASE ONLY.
-- Three people: e-mail only, phone only, and both. Phones are on the reserved fictional numbers
-- +1 202 555 0121 to 0123 and addresses are @example.com, so nothing can reach a real person. It sends
-- nothing: the campaigns are drafts and the made-up inbox is switched off.
-- Run 20270124_shared_crm.sql first, then put your test workspace's id below and run this.
-- It refuses a workspace that has other WhatsApp messages, so it can't land in a live one.
-- To remove it all again, run the block at the bottom.

do $$
declare
    ws uuid := '00000000-0000-0000-0000-000000000000'; -- <<< your TEST workspace id (select id, name from workspaces;)
    owner uuid;
    inbox uuid;
    mail_camp uuid;
    chat_camp uuid;
    mira uuid; noor uuid; omar uuid;
    mira_mail uuid; noor_chat uuid; omar_mail uuid; omar_chat uuid;
    omar_deal uuid;
begin
    select owner_id into owner from public.workspaces where id = ws;
    if owner is null then
        raise exception 'Put your test workspace id on the "ws uuid" line first.';
    end if;
    if exists (select 1 from public.channel_messages where workspace_id = ws and channel = 'whatsapp' and coalesce(meta ->> 'seed', '') not in ('reply_tags', 'chat_list', 'crm')) then
        raise exception 'This workspace already has WhatsApp messages, so it may be live. Use an empty test workspace.';
    end if;
    if exists (select 1 from public.leads where workspace_id = ws and email like 'crm-test-%@example.com') then
        raise exception 'The made-up contacts are already there. Remove them first (see the bottom of this file).';
    end if;

    insert into public.email_accounts (workspace_id, user_id, email, provider, credentials_encrypted, is_active, status, connection_status)
    values (ws, owner, 'crm-test-inbox@example.com', 'custom_imap_smtp', 'made-up', false, 'paused', 'paused')
    returning id into inbox;

    insert into public.campaigns (workspace_id, created_by, name, status, channel)
    values (ws, owner, 'CRM test e-mail (made up)', 'draft', 'email') returning id into mail_camp;
    insert into public.campaigns (workspace_id, created_by, name, status, channel)
    values (ws, owner, 'CRM test WhatsApp (made up)', 'draft', 'whatsapp') returning id into chat_camp;

    insert into public.leads (workspace_id, email, first_name, last_name, company)
    values (ws, 'crm-test-mira@example.com', 'Mira', 'EmailOnly', 'Made-up Mail Co') returning id into mira;
    insert into public.leads (workspace_id, phone, phone_e164, first_name, last_name, company)
    values (ws, '+12025550122', '+12025550122', 'Noor', 'PhoneOnly', 'Made-up Phone Co') returning id into noor;
    insert into public.leads (workspace_id, email, phone, phone_e164, first_name, last_name, company)
    values (ws, 'crm-test-omar@example.com', '+12025550123', '+12025550123', 'Omar', 'Both', 'Made-up Both Co') returning id into omar;

    insert into public.campaign_leads (workspace_id, campaign_id, lead_id, status, crm_status)
    values (ws, mail_camp, mira, 'replied', 'interested') returning id into mira_mail;
    insert into public.campaign_leads (workspace_id, campaign_id, lead_id, status, crm_status)
    values (ws, chat_camp, noor, 'replied', 'interested') returning id into noor_chat;
    insert into public.campaign_leads (workspace_id, campaign_id, lead_id, status, crm_status)
    values (ws, mail_camp, omar, 'replied', 'meeting_booked') returning id into omar_mail;
    insert into public.campaign_leads (workspace_id, campaign_id, lead_id, status, crm_status)
    values (ws, chat_camp, omar, 'replied', 'interested') returning id into omar_chat;

    insert into public.messages (workspace_id, email_account_id, campaign_id, campaign_lead_id, lead_id, thread_key, direction, from_email, to_email, subject, body_text, message_id, is_read, received_at)
    values
        (ws, inbox, mail_camp, mira_mail, mira, '<crm-test-mira@example.com>', 'outbound', 'crm-test-inbox@example.com', 'crm-test-mira@example.com', 'A made-up hello', 'Hi Mira, a made-up first e-mail.', '<crm-test-1@example.com>', true, now() - interval '3 days'),
        (ws, inbox, mail_camp, mira_mail, mira, '<crm-test-mira@example.com>', 'inbound', 'crm-test-mira@example.com', 'crm-test-inbox@example.com', 'Re: A made-up hello', 'Yes, I am interested.', '<crm-test-2@example.com>', true, now() - interval '2 days'),
        (ws, inbox, mail_camp, omar_mail, omar, '<crm-test-omar@example.com>', 'outbound', 'crm-test-inbox@example.com', 'crm-test-omar@example.com', 'A made-up hello', 'Hi Omar, a made-up first e-mail.', '<crm-test-3@example.com>', true, now() - interval '4 days'),
        (ws, inbox, mail_camp, omar_mail, omar, '<crm-test-omar@example.com>', 'inbound', 'crm-test-omar@example.com', 'crm-test-inbox@example.com', 'Re: A made-up hello', 'Tuesday 3pm works for me.', '<crm-test-4@example.com>', true, now() - interval '1 day');

    insert into public.channel_messages (workspace_id, channel, direction, status, lead_id, campaign_id, campaign_lead_id, contact, contact_name, body, thread_id, message_type, meta, sent_at)
    values
        (ws, 'whatsapp', 'outbound', 'read', noor, chat_camp, noor_chat, '+12025550122', 'Noor PhoneOnly', 'Hi Noor, a made-up first message.', '+12025550122', 'text', '{"seed":"crm"}', now() - interval '2 days'),
        (ws, 'whatsapp', 'inbound', 'received', noor, chat_camp, noor_chat, '+12025550122', 'Noor PhoneOnly', 'Interested, tell me more.', '+12025550122', 'text', '{"seed":"crm"}', now() - interval '1 day'),
        (ws, 'whatsapp', 'outbound', 'read', omar, chat_camp, omar_chat, '+12025550123', 'Omar Both', 'Hi Omar, I also sent you an e-mail.', '+12025550123', 'text', '{"seed":"crm"}', now() - interval '3 days'),
        (ws, 'whatsapp', 'inbound', 'received', omar, chat_camp, omar_chat, '+12025550123', 'Omar Both', 'Saw it, replying there.', '+12025550123', 'text', '{"seed":"crm"}', now() - interval '2 days');

    -- Mira and Omar have deals. Noor has none yet, so "Create Deals" and "Bring in interested leads" have work to do.
    insert into public.crm_deals (workspace_id, lead_id, campaign_lead_id, thread_key, title, company, contact_name, contact_email, stage, value_cents, owner_user_id)
    values (ws, mira, mira_mail, '<crm-test-mira@example.com>', 'Made-up Mail Co — Mira EmailOnly', 'Made-up Mail Co', 'Mira EmailOnly', 'crm-test-mira@example.com', 'interested', 250000, owner);
    insert into public.crm_deals (workspace_id, lead_id, campaign_lead_id, thread_key, title, company, contact_name, contact_email, contact_phone, source_channel, stage, value_cents, owner_user_id)
    values (ws, omar, omar_mail, '<crm-test-omar@example.com>', 'Made-up Both Co — Omar Both', 'Made-up Both Co', 'Omar Both', 'crm-test-omar@example.com', '+12025550123', 'email', 'meeting_booked', 800000, owner)
    returning id into omar_deal;
    insert into public.crm_tasks (workspace_id, deal_id, lead_id, title, due_at, created_by_user_id)
    values (ws, omar_deal, omar, 'Send the made-up proposal', now() + interval '2 days', owner);
end $$;

-- To remove the made-up contacts again (uncomment, set the same workspace id, run):
-- delete from public.crm_deals where workspace_id = '<test workspace id>' and lead_id in (select id from public.leads where workspace_id = '<test workspace id>' and (email like 'crm-test-%@example.com' or phone_e164 = '+12025550122'));
-- delete from public.channel_messages where workspace_id = '<test workspace id>' and meta ->> 'seed' = 'crm';
-- delete from public.campaigns where workspace_id = '<test workspace id>' and name in ('CRM test e-mail (made up)', 'CRM test WhatsApp (made up)');
-- delete from public.email_accounts where workspace_id = '<test workspace id>' and email = 'crm-test-inbox@example.com';
-- delete from public.leads where workspace_id = '<test workspace id>' and (email like 'crm-test-%@example.com' or phone_e164 = '+12025550122');
