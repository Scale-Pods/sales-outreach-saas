# Environment variables: what goes where

One environment for the whole app (voice + email). The values live in `.env.local` on your computer and in
**Vercel → Project → Settings → Environment Variables** for the live site. `.env.local` is git-ignored:
never commit it and never paste the values into chats or tickets.

## How to fill and upload

1. Open `.env.local`. Every key is already listed and grouped in sections.
2. Fill every empty value using the table below. Keys marked **Already set** need no action.
3. In Vercel: delete any old variables with the same names, then **Add Environment Variable → Import .env**,
   choose `.env.local`, select type **Secret**, environments **Production** and **Preview**, then **Save**.
4. **Deployments → latest → ⋯ → Redeploy**. New values only apply after a redeploy.

Every key must have a value before you import (Vercel rejects empty values and duplicate keys).

---

## App

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `APP_PUBLIC_URL` | Already set | The live address of the app, no trailing slash. Voice webhooks, the knowledge-base tool and email links are built from it. | Your Vercel URL now; your own domain later. |
| `NEXT_PUBLIC_APP_URL` | Already set | Same address. Used in email tracking links, unsubscribe links, team invites and Google sign-in. | Same value as `APP_PUBLIC_URL`. |
| `JWT_SECRET` | Already set | Signs everyone's login session. | Generated. Keep it fixed: changing it signs everyone out. |
| `PLATFORM_ADMIN_EMAILS` | Already set | Logins that can open the Developer admin console. | Comma-separated emails. |
| `ADMIN_STEP_UP_MFA` | Optional | Set to `on` to ask for a fresh authenticator code before each admin fix. Off by default: the code at sign-in is enough. | `on` or unset. |

## Supabase (one project for voice and email)

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `SUPABASE_URL` | Already set | The project address. | Supabase → Project Settings → Data API. |
| `SUPABASE_SERVICE_ROLE_KEY` | Already set | Full server access. Server only. | Supabase → Project Settings → API Keys → `service_role` (or the secret key). |
| `SUPABASE_PUBLISHABLE_KEY` | **Fill** | Public key used for sign-in. Without it nobody can open the email part. | Supabase → Project Settings → API Keys → **publishable key** (`sb_publishable_…`) or the legacy **anon** key. |

## Voice

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `VOICE_WEBHOOK_SECRET` | Already set | Secret header Vapi sends with every call report and knowledge-base lookup. | Keep as is: live agents already use it. |
| `VOICE_ENGINE_SECRET` | Already set | Protects the voice timer (`/api/voice/engine/tick`) and `/relink`. | Must equal `engine_secret` in the Supabase table `voice_engine_settings`. |
| `VOICE_ENGINE_WORKER` | Already set (`off`) | Built-in timer loop. Off on Vercel because Supabase runs the timers. | `on` only on an always-on server. |

## Email

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `CRON_SECRET` | Already set | Protects the email timer (`/api/email/cron/tick`). Separate from the voice secret. | Generated. Put the same value in `email_engine_settings.cron_secret` (script `email/042`, step 3). |
| `ENCRYPTION_KEY` | **Fill** | Locks and unlocks stored inbox passwords and Google tokens. | **Must be the exact value from the old email app** (its Vercel settings). A new value breaks every connected inbox. |
| `CREDENTIAL_LEGACY_KEY_FALLBACK` | Optional | Leave unset at first. Set to `off` once `scripts/sql/progress_073_rekey.sql` shows no inbox as "not checked yet": the app then stops trusting the old built-in key. | Old inbox logins are re-encrypted automatically by the cron tick after migration 073. |
| `UNSUBSCRIBE_SECRET` | **Fill** | Signs unsubscribe links in sent emails. | **Must be the exact value from the old email app**, or links in already-sent emails stop working. |
| `GCP_CLIENT_ID` | **Fill** | Google OAuth app used to connect Gmail / Workspace inboxes. | Google Cloud Console → APIs & Services → Credentials → your OAuth client. |
| `GCP_CLIENT_SECRET` | **Fill** | Secret of the same OAuth client. | Same place. Also add the redirect URI `https://<your app>/api/email/auth/callback/google` to that client. |
| `MICROSOFT_CLIENT_ID` | Optional | Microsoft app used to connect Outlook.com / Hotmail / Microsoft 365 inboxes. Without it the Microsoft tab says sign-in is not set up. | entra.microsoft.com → App registrations → your app → Overview → Application (client) ID. |
| `MICROSOFT_CLIENT_SECRET` | Optional | Secret of the same app. | Same app → Certificates & secrets → New client secret → copy the **Value** (shown once). Note its expiry date. |
| `MICROSOFT_REDIRECT_URI` | Optional | Exact callback registered on the app. Defaults to `https://<app>/api/email/auth/callback/microsoft`. | Same app → Authentication → Web → Redirect URIs. |
| `MICROSOFT_TENANT` | Optional | `common` (default, personal and work accounts), `consumers` (personal only) or `organizations`. Must fit the app's supported account types. | Same app → Overview → Supported account types. |
| `REOON_API_KEY` | **Fill** | Email verification before sending. | reoon.com → dashboard → API. |

## WhatsApp (shared ScalePods Meta app)

The sales app uses the same Meta app as the HR app. Copy the values from Aqib's WhatsApp integration guide (or the HR app's Vercel settings); never commit them.

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `NEXT_PUBLIC_META_APP_ID` / `META_APP_ID` | **Fill** | The shared Meta app id, for the Connect with Meta popup and the code exchange. | Aqib's guide, section 2. |
| `NEXT_PUBLIC_META_CONFIG_ID` | **Fill** | Embedded Signup configuration id. | Aqib's guide, section 2 (or a sales-only configuration in the Meta app). |
| `META_APP_SECRET` | **Fill** | Swaps the popup's code for the customer's token and checks Meta's webhook signatures. Server only. | Aqib's guide / HR app's Vercel settings. |
| `META_GRAPH_VERSION` | Optional | Graph API version. Defaults to `v27.0`. | Aqib's guide. |
| `WHATSAPP_VERIFY_TOKEN` | **Fill** | Meta checks it when each sales number's webhook address is set. Any long random string. | Generate one. |
| `META_SYSTEM_USER_TOKEN` | Optional | Lets the sales app send from ScalePods' shared line when a workspace hasn't connected a number. Replies to that line go to the HR app. | Aqib's guide / HR app's Vercel settings. |
| `META_FALLBACK_WABA_ID` | Optional | ScalePods' own WhatsApp account (the shared line's). Only for `scripts/whatsapp_platform_templates.ts`, which adds the `sales_` templates there so the shared line can send them. | Meta Business Suite → WhatsApp accounts, or ask Aqib. |
| `WHATSAPP_PLATFORM_PHONE_NUMBER_ID` | Optional | The shared line's phone number id. Defaults to the one the HR app uses. | Aqib's guide. |
| `WHATSAPP_WEBHOOK_BASE_URL` | Optional | Public base address for the webhook (`<base>/api/webhooks/whatsapp`). Defaults to `NEXT_PUBLIC_APP_URL`, then the request's address. | Your app's address. |
| `WHATSAPP_DEFAULT_2FA_PIN` | Optional | Two-step PIN used to register a number. Without it a random PIN is made per number and stored encrypted. | Choose 6 digits. |

WhatsApp runs entirely in the app; no n8n. Its scheduled work (campaign sends, hourly template and number checks) runs inside the existing email timer (`/api/email/cron/tick`, every minute), so no new schedule is needed; `/api/whatsapp/cron` with the same `CRON_SECRET` runs it on its own if wanted. Incoming messages, delivery statuses, opt-outs and AI replies are handled by `app/api/webhooks/whatsapp` and `lib/whatsapp/*`. AI replies use `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` (already set for email AI).

Each customer's Meta token and registration PIN are stored only encrypted (AES-256-GCM with `ENCRYPTION_KEY`), decrypted on the server for the one Meta call that needs them, and never logged or returned to the browser. Everything in this table stays server-side except the two `NEXT_PUBLIC_` ids, which are public by design.

Also add the sales app's domain to the Meta app (App domains, allowed domains for the JavaScript SDK, Embedded Signup configuration). Each number connected in the sales app gets its own webhook address pointing here; the Meta app's main webhook stays with the HR app.

## Notifications (sent through n8n with Gmail)

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `EMAIL_WEBHOOK_URL` | Already set | n8n workflow "ScalePods SaaS — Send Email (app mailer)" that sends lead alerts, support tickets and error alerts. | Keep as is. |
| `SUPPORT_EMAIL` | Already set | Inbox that receives support tickets. | Any address. |
| `ENGINE_ALERT_EMAIL` | Already set | Inbox that receives voice/email engine error alerts. | Any address. |

## AI

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | Already set | Claude: call analysis, help assistant, email AI. | console.anthropic.com → API keys. |
| `OPENAI_API_KEY` | Already set | Voice "Ask AI" prompt writer and email AI features. | platform.openai.com → API keys. |
| `IMPROVE_VOICE_AGENT_PROMPT_MODEL` | Already set (`gpt-4.1`) | Model used by "Ask AI". | Leave as is. |
| `GEMINI_API_KEY` | **Fill** | Email reply triage. | aistudio.google.com → Get API key (or the old email app value). |
| `OPENROUTER_API_KEY` | **Fill** | Email decision engine. | openrouter.ai → Keys (or the old email app value). |

## Billing (Razorpay)

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `RAZORPAY_KEY_ID` | **Fill** | Razorpay account key. | Razorpay Dashboard → Account & Settings → API Keys. |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | **Fill** | Same key, used by the checkout window. | Same value as `RAZORPAY_KEY_ID`. |
| `RAZORPAY_KEY_SECRET` | **Fill** | Razorpay secret. | Shown once when you create the API key. |
| `RAZORPAY_WEBHOOK_SECRET` | **Fill** | Verifies Razorpay's payment notifications. | Razorpay → Webhooks → add `https://<your app>/api/email/razorpay/webhook`, choose a secret, paste it here. |
| `RAZORPAY_PLAN_BASIC_MONTHLY` | **Fill** | Razorpay plan for **Basic ₹2,499/month**. | Razorpay → Subscriptions → Plans → create the plan → copy its `plan_…` id. |
| `RAZORPAY_PLAN_PRO_MONTHLY` | **Fill** | Razorpay plan for **Growth ₹7,999/month**. | Same; the key keeps the old "PRO" name. |
| `RAZORPAY_PLAN_ENTERPRISE_MONTHLY` | **Fill** | Razorpay plan for **Enterprise ₹24,999/month**. | Same. |

Create new Razorpay plans at these amounts. The old email app's plans charge test amounts (₹1 / ₹2 / ₹3).

## Old n8n voice links (temporary)

| Variable | Status | What it is | Where to get it |
|---|---|---|---|
| `N8N_VOICE_WEBHOOK_URL` | Already set | Fallback from before voice moved into the app. | Delete after a week of stable calls. |
| `N8N_VOICE_WEBHOOK_SECRET` | Already set | Same. | Delete together with the line above. |

---

## After the variables: one-time setup outside the app

| Where | What to do |
|---|---|
| Supabase SQL editor | Run `supabase/migrations/email/042_email_engine_timer.sql` after filling step 3 (`app_url` = your app address, `cron_secret` = `CRON_SECRET`). See `supabase/README.md`. |
| Google Cloud Console | OAuth client → Authorized redirect URIs → add `https://<your app>/api/email/auth/callback/google`. |
| Razorpay | Webhook URL `https://<your app>/api/email/razorpay/webhook`; create the three plans above. |
| Old email app | Switch off its Cloudflare cron worker and its deployment once the merged app is live. |

## When you move to your own domain

1. Change `APP_PUBLIC_URL` and `NEXT_PUBLIC_APP_URL` in Vercel, then redeploy.
2. Supabase: `update voice_engine_settings set app_url = 'https://<domain>' where id = 1;`
   and `update email_engine_settings set app_url = 'https://<domain>' where id = 1;`
3. Re-link the voice agents: `POST https://<domain>/api/voice/engine/relink` with header
   `Authorization: Bearer <VOICE_ENGINE_SECRET>`.
4. Update the Google redirect URI and the Razorpay webhook URL to the new domain.
