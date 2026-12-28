-- MADE-UP WhatsApp chats, 300 of them, for checking search, filters, sorting and paging. FOR A TEST
-- DATABASE ONLY. The numbers are in the fictional +1 303/404/505 555 01xx range, so nothing can ever
-- reach a real person. It sends nothing: the rows only go into the database.
-- Put your test workspace's id below and run it. It refuses a workspace that has other WhatsApp messages
-- (the made-up reply tag chats are fine), so it can't land in a live one. Remove: see the bottom.

do $$
declare
    ws uuid := '00000000-0000-0000-0000-000000000000'; -- <<< your TEST workspace id (select id, name from workspaces;)
    owner uuid;
    camp_a uuid;
    camp_b uuid;
    camp uuid;
    lead uuid;
    enrolment uuid;
    n text;
    person text;
    firm text;
    grp text;
    words text;
    firsts text[] := array['Aarav', 'Bella', 'Chirag', 'Divya', 'Elena', 'Farhan', 'Grace', 'Hugo', 'Isha', 'Jonas', 'Kavya', 'Liam', 'Meera', 'Noah', 'Olivia', 'Priya', 'Quentin', 'Rhea', 'Sofia', 'Tarun'];
    lasts text[] := array['Iyer', 'Khan', 'Lopez', 'Mehta', 'Novak', 'Okafor', 'Patel', 'Quinn', 'Rossi', 'Sharma', 'Tanaka', 'Usman', 'Varga', 'Walsh', 'Zhou'];
    firms text[] := array['Northwind Cooling', 'Bluefin Logistics', 'Cedar Dental', 'Harbor Foods', 'Summit Solar', 'Orchid Clinics', 'Granite Works'];
    started timestamptz;
begin
    select owner_id into owner from public.workspaces where id = ws;
    if owner is null then
        raise exception 'Put your test workspace id on the "ws uuid" line first.';
    end if;
    if exists (select 1 from public.channel_messages where workspace_id = ws and channel = 'whatsapp' and coalesce(meta ->> 'seed', '') not in ('reply_tags', 'chat_list')) then
        raise exception 'This workspace already has WhatsApp messages, so it may be live. Use an empty test workspace.';
    end if;
    if exists (select 1 from public.channel_messages where workspace_id = ws and meta ->> 'seed' = 'chat_list') then
        raise exception 'The made-up chats are already there. Remove them first (see the bottom of this file).';
    end if;

    -- draft campaigns: nothing sends from a draft
    insert into public.campaigns (workspace_id, created_by, name, status, channel)
    values (ws, owner, 'Chat list test A (made up)', 'draft', 'whatsapp') returning id into camp_a;
    insert into public.campaigns (workspace_id, created_by, name, status, channel)
    values (ws, owner, 'Chat list test B (made up)', 'draft', 'whatsapp') returning id into camp_b;

    for i in 0..299 loop
        n := '+1' || (array['303', '404', '505'])[i / 100 + 1] || '55501' || lpad((i % 100)::text, 2, '0');
        person := firsts[i % 20 + 1] || ' ' || lasts[i % 15 + 1];
        firm := firms[i % 7 + 1];
        camp := case when i % 3 = 0 then camp_b else camp_a end;
        -- every 5 hours further back, so some windows are open and most are closed
        started := now() - (i * interval '5 hours') - interval '1 hour';
        grp := (array['positive', 'question', 'not_interested', 'ooo', 'objection', 'other'])[i % 6 + 1];
        words := (array['Yes, please send details.', 'What does it cost per month?', 'Not for us, thanks.', 'I am away until next week.', 'We already use another tool.', 'ok'])[i % 6 + 1];

        insert into public.leads (workspace_id, email, phone, phone_e164, first_name, last_name, company)
        values (ws, 'chat-list-test-' || i || '@example.com', n, n, split_part(person, ' ', 1), split_part(person, ' ', 2), firm)
        returning id into lead;

        insert into public.campaign_leads (workspace_id, campaign_id, lead_id, status, crm_status)
        values (ws, camp, lead, case when i % 4 = 0 then 'sent' else 'replied' end, 'lead')
        returning id into enrolment;

        insert into public.channel_messages (workspace_id, channel, direction, status, lead_id, campaign_id, campaign_lead_id, contact, contact_name, body, thread_id, message_type, meta, sent_at)
        values (ws, 'whatsapp', 'outbound', 'delivered', lead, camp, enrolment, n, person, 'Hi ' || split_part(person, ' ', 1) || ', a made-up note about ' || firm || '.', n, 'text', '{"seed":"chat_list"}', started - interval '20 minutes');

        -- one in four never answered
        if i % 4 <> 0 then
            insert into public.channel_messages (workspace_id, channel, direction, status, lead_id, campaign_id, campaign_lead_id, contact, contact_name, body, thread_id, message_type, meta, sent_at)
            values (ws, 'whatsapp', 'inbound', 'received', lead, camp, enrolment, n, person, words, n, 'text',
                    jsonb_build_object('seed', 'chat_list', 'reply', jsonb_build_object('group', grp, 'intent', grp, 'confidence', 0.9, 'urgency', 0, 'model', 'made_up')), started);
            -- and some of those were answered
            if i % 3 = 0 then
                insert into public.channel_messages (workspace_id, channel, direction, status, lead_id, campaign_id, campaign_lead_id, contact, contact_name, body, thread_id, message_type, meta, sent_at)
                values (ws, 'whatsapp', 'outbound', 'read', lead, camp, enrolment, n, person, 'Thanks, noted.', n, 'text', '{"seed":"chat_list"}', started + interval '10 minutes');
            end if;
        end if;
    end loop;
end $$;

-- To remove the made-up chats again (uncomment, set the same workspace id, run):
-- delete from public.channel_messages where workspace_id = '<test workspace id>' and meta ->> 'seed' = 'chat_list';
-- delete from public.campaigns where workspace_id = '<test workspace id>' and name in ('Chat list test A (made up)', 'Chat list test B (made up)');
-- delete from public.leads where workspace_id = '<test workspace id>' and email like 'chat-list-test-%@example.com';
