-- MADE-UP WhatsApp chats for checking reply tags. FOR A TEST DATABASE ONLY.
-- One chat per kind of reply, on the reserved fictional numbers +1 202 555 0101 to 0111, so nothing can
-- ever reach a real person. It sends nothing: the rows only go into the database.
-- Run 20270122_whatsapp_reply_tags.sql first, then put your test workspace's id below and run this.
-- It refuses a workspace that already has other WhatsApp messages, so it can't land in a live one.
-- To remove it all again, run the block at the bottom.

do $$
declare
    ws uuid := '00000000-0000-0000-0000-000000000000'; -- <<< your TEST workspace id (select id, name from workspaces;)
    owner uuid;
    camp uuid;
    lead uuid;
    enrolment uuid;
    c record;
    n text;
begin
    select owner_id into owner from public.workspaces where id = ws;
    if owner is null then
        raise exception 'Put your test workspace id on the "ws uuid" line first.';
    end if;
    if exists (select 1 from public.channel_messages where workspace_id = ws and channel = 'whatsapp' and coalesce(meta ->> 'seed', '') not in ('reply_tags', 'chat_list')) then
        raise exception 'This workspace already has WhatsApp messages, so it may be live. Use an empty test workspace.';
    end if;
    if exists (select 1 from public.channel_messages where workspace_id = ws and meta ->> 'seed' = 'reply_tags') then
        raise exception 'The made-up chats are already there. Remove them first (see the bottom of this file).';
    end if;

    -- a draft campaign: nothing sends from a draft. It only gives the chats a CRM status to move.
    insert into public.campaigns (workspace_id, created_by, name, status, channel)
    values (ws, owner, 'Reply tag test (made up)', 'draft', 'whatsapp')
    returning id into camp;

    for c in
        select * from (values
            (1,  'Asha Interested',     'Yes, I am interested. Tell me more.',                                   'positive',       'interested',     'interested'),
            (2,  'Ben Booking',         'Booked Tuesday 3pm, see you then.',                                     'booking',        'meeting_booked', 'meeting_booked'),
            (3,  'Chen Question',       'Does it work with our CRM?',                                            'question',       'question',       'lead'),
            (4,  'Dia Concern',         'It looks too expensive for us right now.',                              'objection',      'objection',      'lead'),
            (5,  'Eli NotInterested',   'No thanks, not interested.',                                            'not_interested', 'not_interested', 'not_interested'),
            (6,  'Farah WrongPerson',   'I am not the right person for this.',                                   'wrong_person',   'wrong_person',   'wrong_person'),
            (7,  'Gus Stop',            'Please stop messaging me.',                                             'opted_out',      'unsubscribe',    'unsubscribe'),
            (8,  'Hana Away',           'I am out of the office until Monday.',                                  'ooo',            'out_of_office',  'lead'),
            (9,  'Ivan AutoReply',      'Thank you for contacting us. We will get back to you shortly.',         'auto',           'out_of_office',  'lead'),
            (10, 'Jo Other',            'ok',                                                                    'other',          'lead',           'lead'),
            (11, 'Kai YesThenAway',     'Sounds good, I am interested.',                                         'positive',       'interested',     'interested')
        ) as t(i, person, words, grp, intent, crm)
    loop
        n := '+120255501' || lpad(c.i::text, 2, '0');

        insert into public.leads (workspace_id, email, phone, phone_e164, first_name, last_name, company)
        values (ws, 'reply-tag-test-' || c.i || '@example.com', n, n, split_part(c.person, ' ', 1), split_part(c.person, ' ', 2), 'Made-up Co')
        returning id into lead;

        insert into public.campaign_leads (workspace_id, campaign_id, lead_id, status, crm_status)
        values (ws, camp, lead, 'replied', c.crm)
        returning id into enrolment;

        insert into public.channel_messages (workspace_id, channel, direction, status, lead_id, campaign_id, campaign_lead_id, contact, contact_name, body, thread_id, message_type, meta, sent_at)
        values (ws, 'whatsapp', 'outbound', 'read', lead, camp, enrolment, n, c.person, 'Hi, this is a made-up first message.', n, 'text', '{"seed":"reply_tags"}', now() - interval '2 days' + c.i * interval '1 minute');

        insert into public.channel_messages (workspace_id, channel, direction, status, lead_id, campaign_id, campaign_lead_id, contact, contact_name, body, thread_id, message_type, meta, sent_at)
        values (ws, 'whatsapp', 'inbound', 'received', lead, camp, enrolment, n, c.person, c.words, n, 'text',
                jsonb_build_object('seed', 'reply_tags', 'reply', jsonb_build_object('group', c.grp, 'intent', c.intent, 'confidence', 0.95, 'urgency', 0, 'model', 'made_up')),
                now() - interval '1 day' + c.i * interval '1 minute');

        -- the last one said yes, then their phone sent an away message: the chat must stay "Interested"
        if c.i = 11 then
            insert into public.channel_messages (workspace_id, channel, direction, status, lead_id, campaign_id, campaign_lead_id, contact, contact_name, body, thread_id, message_type, meta, sent_at)
            values (ws, 'whatsapp', 'inbound', 'received', lead, camp, enrolment, n, c.person, 'I am out of the office today.', n, 'text',
                    '{"seed":"reply_tags","reply":{"group":"ooo","intent":"out_of_office","confidence":1,"urgency":0,"model":"made_up"}}', now() - interval '2 hours');
        end if;
    end loop;
end $$;

-- To remove the made-up chats again (uncomment, set the same workspace id, run):
-- delete from public.whatsapp_chats where workspace_id = '<test workspace id>' and (contact like '+1202555010%' or contact like '+1202555011%');
-- delete from public.channel_messages where workspace_id = '<test workspace id>' and meta ->> 'seed' = 'reply_tags';
-- delete from public.campaigns where workspace_id = '<test workspace id>' and name = 'Reply tag test (made up)';
-- delete from public.leads where workspace_id = '<test workspace id>' and email like 'reply-tag-test-%@example.com';
