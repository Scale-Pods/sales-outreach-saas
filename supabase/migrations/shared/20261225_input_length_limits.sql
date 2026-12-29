-- Optional backstop: the app already checks these lengths (lib/validation/limits.ts).
-- NOT VALID leaves existing rows alone; new rows and later edits must fit. Safe to run again.
-- To undo: alter table public.<table> drop constraint <table>_name_length;
do $$
declare t text;
begin
    foreach t in array array['campaigns', 'campaign_subsequences', 'workspace_agents', 'webhooks', 'workspaces'] loop
        if to_regclass('public.' || t) is not null
           and not exists (select 1 from pg_constraint where conname = t || '_name_length' and conrelid = ('public.' || t)::regclass) then
            execute format('alter table public.%I add constraint %I check (char_length(name) <= 200) not valid', t, t || '_name_length');
        end if;
    end loop;
end $$;
