-- Calls are no longer limited per day: the campaign's days, hours and gaps decide the pace, and the plan's
-- monthly calls decide the total. The scheduler still reads daily_cap, so it is set to the column's maximum.
alter table public.workspace_voice_settings alter column daily_cap set default 100000;
update public.workspace_voice_settings set daily_cap = 100000;
