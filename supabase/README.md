# Supabase SQL scripts

One Supabase project serves the whole app. The scripts are sorted by product, so a change for one
channel never needs to touch another channel's folder.

```
supabase/migrations/
├── shared/     workspace-wide pieces used by every channel (settings, credentials vault, support, admin)
├── voice/      AI voice calling (agents, knowledge base, calls, Twilio numbers, voice engine timer)
├── email/      email product (inboxes, campaigns, Unibox, CRM, AI agents, billing, email engine timer)
└── whatsapp/   reserved for the WhatsApp channel (empty for now)
```

How to run a script: Supabase → **SQL editor** → New query → paste the whole file → **Run**.
Every script is written to be safe to run again.

## Rules for new scripts

- Put it in the folder of the channel it belongs to. Name voice/shared files `YYYYMMDD_what_it_does.sql`
  and email files with the next number (`043_…`).
- A channel script only creates or changes its own objects: `voice_*` for voice, email tables for email,
  `whatsapp_*` for WhatsApp. Anything every channel needs goes in `shared/`.
- Keep each channel's timer separate: voice uses `voice_engine_settings` + `VOICE_ENGINE_SECRET`,
  email uses `email_engine_settings` + `CRON_SECRET`.
- Never edit a script that has already been run in production; add a new one instead.
- Every number is used once within a folder (files named by date may share a day; `npm test` checks the numbered ones).

## Run order for a brand-new Supabase project

Earlier scripts create tables that later ones extend, so a fresh database needs this order:

| # | Script | What it does |
|---|--------|--------------|
| 1 | `email/001` … `email/041` | Core schema: workspaces, members, auth profile, email accounts, campaigns, leads, Unibox, CRM, AI agents, billing, credits, ops admin, support tickets |
| 2 | `voice/20261123_voice_call_analyses.sql` | Voice calls, call attempts, call steps on campaigns, workspace voice settings, credentials vault, scheduler functions |
| 3 | `voice/20261125_voice_saas_ready.sql` | Campaign voice stats, reply-tracking rule, rescheduling |
| 4 | `voice/20261127_voice_agents_kb.sql` | Voice agents, knowledge base sources/chunks and search, recordings |
| 5 | `shared/20261128_platform_admin.sql` | Developer admin: delete-workspace function |
| 6 | `shared/20261201_workspace_settings.sql` | Workspace settings store, default voice settings for new workspaces |
| 7 | `shared/20261202_support_runs_ai_key.sql` | Support tickets, automation run log, workspace's own AI key |
| 8 | `shared/20261203_channel_messages.sql` | Channel message log (email / WhatsApp overview pages) |
| 9 | `voice/20261204_twilio_numbers_compliance.sql` | Twilio phone numbers and compliance bundles |
| 10 | `voice/20261205_test_call_tracking.sql` | Test calls in the live-call monitor |
| 11 | `voice/20261206_not_picked_calls.sql` | Not-picked calls and campaign stats |
| 12 | `voice/20261207_keep_recording_link.sql` | Keeps the archived recording link on a call |
| 13 | `voice/20261208_voice_engine.sql` | Voice engine timer (pg_cron every 5 s → `/api/voice/engine/tick`) |
| 14 | `email/042_email_engine_timer.sql` | Email engine timer (pg_cron every minute → `/api/email/cron/tick`) |
| 15 | `shared/20270125_app_sessions.sql` | Signed-in devices and signing them out |

Note: scripts 2–4 and 6–7 were written before the folders were split. Besides their `voice_*` objects,
they add voice columns and triggers to the shared `campaigns` / `campaign_leads` tables and to
`workspace_settings`. They are already applied, so they stay as they are.

## Status on the production project (jmnubeunijhfkjbfpnfa)

The database keeps its own record of scripts run through Supabase's migration tool. Read it with:

```sql
select version, name from supabase_migrations.schema_migrations order by version;
```

Scripts pasted into the SQL editor do not appear there, so a missing line is not proof that a script
never ran: check for what it creates.

- `email/089_unified_fractional_credits.sql`: **not run** (checked Dec 31, 2026). Optional today.

Check what is scheduled:

```sql
select jobname, schedule, active from cron.job order by jobname;
-- expect: scalepods-email-engine, scalepods-voice-engine, scalepods-voice-engine-cleanup
```
