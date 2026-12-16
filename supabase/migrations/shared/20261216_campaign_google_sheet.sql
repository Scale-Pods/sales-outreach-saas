-- Google Sheet connection per voice campaign (import leads from a sheet, write call results back to it).
-- Safe to run more than once.
alter table public.campaigns
    add column if not exists sheet_id         text,         -- the connected spreadsheet (set only after the customer proved they can see it)
    add column if not exists sheet_url        text,
    add column if not exists sheet_title      text,
    add column if not exists sheet_tab        text,         -- the tab used for leads and results
    add column if not exists sheet_phone_col  text,         -- header of the phone column (leads are matched by phone)
    add column if not exists sheet_columns    jsonb not null default '{}'::jsonb,  -- result -> header in the sheet, e.g. {"sentiment":"Sentiment"}
    add column if not exists sheet_writeback  boolean not null default false,
    add column if not exists sheet_error      text,         -- last problem writing to the sheet (shown on the campaign)
    add column if not exists sheet_synced_at  timestamptz,
    add column if not exists sheet_pending    jsonb,        -- a connection waiting for its confirmation code
    add column if not exists sheet_managed    boolean not null default false;  -- ready-made sheet created by ScalePods
