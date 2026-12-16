-- Run after applying 064 (twice). Every check raises on failure.
do $$
declare r record;
begin
  -- Backfill from custom fields / custom variables
  select * into r from public.leads where email = 'sf@x.com';
  if r.country <> 'United States' or r.state <> 'CA' or r.city <> 'San Francisco' then
    raise exception 'sf backfill wrong: % % %', r.country, r.state, r.city; end if;
  if r.timezone is not null then raise exception 'timezone is left to the app'; end if;
  select * into r from public.leads where email = 'var@x.com';
  if r.country <> 'Germany' then raise exception 'custom_variables country not trimmed/backfilled: %', r.country; end if;
  select * into r from public.leads where email = 'none@x.com';
  if r.country is not null or r.city is not null then raise exception 'lead without location was changed'; end if;
  select * into r from public.leads where email = 'blank@x.com';
  if r.country is not null then raise exception 'blank country should stay null'; end if;

  -- Existing campaigns keep the old behaviour
  if exists (select 1 from public.campaigns where send_in_lead_timezone) then
    raise exception 'existing campaigns must default to false'; end if;

  -- Constraints
  begin
    update public.leads set timezone_source = 'guess' where email = 'sf@x.com';
    raise exception 'bad timezone_source accepted';
  exception when check_violation then null; end;
  begin
    update public.leads set timezone = repeat('x', 65) where email = 'sf@x.com';
    raise exception 'over-long timezone accepted';
  exception when check_violation then null; end;
  update public.leads set timezone = 'America/Los_Angeles', timezone_source = 'manual' where email = 'sf@x.com';

  if (select count(*) from pg_constraint where conname in ('leads_timezone_source_check', 'leads_location_length_check')) <> 2 then
    raise exception 'constraints missing or duplicated'; end if;
  raise notice '064 checks passed';
end $$;
