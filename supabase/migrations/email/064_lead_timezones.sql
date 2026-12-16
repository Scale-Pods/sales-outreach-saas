-- 064: Lead-level timezones and "send in each lead's local time" campaigns.
--
-- leads: where the lead is (country / state / city) and the timezone worked out
-- from it (or given explicitly), with where that timezone came from.
-- campaigns: opt-in flag to apply the send window and days in each lead's own
-- timezone; leads with no known timezone keep using campaigns.timezone.
-- Additive only: existing campaigns keep send_in_lead_timezone = false and
-- behave exactly as before.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS country text,
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS timezone text,
  ADD COLUMN IF NOT EXISTS timezone_source text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'leads_timezone_source_check' AND conrelid = 'public.leads'::regclass
  ) THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_timezone_source_check
      CHECK (timezone_source IS NULL OR timezone_source IN
        ('explicit', 'manual', 'city', 'state', 'country', 'location', 'phone'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'leads_location_length_check' AND conrelid = 'public.leads'::regclass
  ) THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_location_length_check
      CHECK (
        coalesce(length(country), 0) <= 80
        AND coalesce(length(state), 0) <= 120
        AND coalesce(length(city), 0) <= 120
        AND coalesce(length(timezone), 0) <= 64
      );
  END IF;
END $$;

COMMENT ON COLUMN public.leads.timezone IS
  'IANA timezone of the lead (e.g. America/New_York). Set from import/API/custom fields or inferred from city/state/country/phone; see timezone_source.';
COMMENT ON COLUMN public.leads.timezone_source IS
  'How leads.timezone was found: explicit, manual, city, state, country, location or phone.';

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS send_in_lead_timezone boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.campaigns.send_in_lead_timezone IS
  'When true, send_window_start/end and send_days apply in each lead''s own timezone (leads.timezone), falling back to campaigns.timezone when the lead''s is unknown.';

-- Backfill: leads whose custom fields already carry a country, state or city get the
-- plain columns filled so the UI can show them. The timezone itself is worked out
-- by the app (lib/email/lead-timezone.ts) when the lead is next scheduled.
UPDATE public.leads
SET
  country = coalesce(country, nullif(left(trim(coalesce(custom_fields->>'country', custom_variables->>'country')), 80), '')),
  state = coalesce(state, nullif(left(trim(custom_fields->>'state'), 120), '')),
  city = coalesce(city, nullif(left(trim(custom_fields->>'city'), 120), ''))
WHERE (country IS NULL AND (custom_fields ? 'country' OR custom_variables ? 'country'))
   OR (state IS NULL AND custom_fields ? 'state')
   OR (city IS NULL AND custom_fields ? 'city');
