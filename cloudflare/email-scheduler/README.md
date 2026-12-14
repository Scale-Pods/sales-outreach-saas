# ScalePods Email Scheduler (Cloudflare Worker)

Minute-by-minute cron trigger (`* * * * *`) calling `POST $APP_BASE_URL/api/email/cron/tick`.

## Secrets (Required)
Set all three via `wrangler secret put` (never add `[vars]` for `APP_BASE_URL` or `CRON_SECRET`):
- `APP_BASE_URL`: e.g. `https://sales.scalepods.tech`
- `ALLOWED_APP_HOSTS`: comma-separated allowlist of permitted hostnames (e.g. `sales.scalepods.tech`). Empty = refuse everything.
- `CRON_SECRET`: exact match to Vercel `CRON_SECRET`.

## Observability (`[observability]`)
`wrangler.toml` enables `[observability]` (`enabled = true`, `head_sampling_rate = 1`) so 100% of cron invocations, status codes, and logs are persisted in Cloudflare Workers Logs.
- **Free vs Paid plan limits:** Cloudflare Workers Observability (Logs) includes a free daily/monthly log volume quota (exact retention days and included event quota vary by current Cloudflare Workers Free vs Workers Paid plan and could not be verified without live Cloudflare dashboard/account access; check Workers & Pages -> `scalepods-email-scheduler` -> Observability in your dashboard).

See [../../docs/RUNBOOK_EMAIL_SCHEDULER.md](../../docs/RUNBOOK_EMAIL_SCHEDULER.md) for the full go-live checklist and rollback steps.
