# Unsubscribe End-to-End UAT Runbook (3-Variant Team UAT)

## Safety & Isolation Invariants
- **Shared Supabase Project:** `.env.local` points to `jmnubeunijhfkjbfpnfa` (`17` workspaces). Never run unscoped `npm run email:worker` or `scripts/email-worker.ts --once`.
- **Scoped Dispatch Only:** `scripts/uat_unsubscribe_live.ts dispatch-loop` passes `{ targetCampaignId }` to `runDispatchPass()` in `lib/email/supabase-dispatch.ts` so `[PROD SOAK] Nov 28 -> Mon 30` and all other active campaigns remain untouched.
- **Target Workspace & Senders:** `Founder Test's Workspace` (`6fca95dd-4322-49dd-9f07-ddc857a300e2`), sending strictly from:
  - **Variant A (Header only)** & **Variant B (Body link only):** `naveen@scalepods.co` (`1ce796b7-c666-4deb-b1b1-229f98e53c9c`, `30/day` limit, expected `24` sends)
  - **Variant C (Both, 2 steps):** `mikasa@scalepods.org` (`b7a87041-cca3-4971-8899-9e03528dbf8e`, `30/day` limit, expected `24` max sends)
- **Recipient Allowlist:** `UAT_RECIPIENTS` (`12` team emails) + `UAT_ALLOW_CONNECTED=naveenr.aidev@gmail.com`. Any other connected inbox is refused.
- **Tunnel Base URL:** `APP_PUBLIC_URL` and `NEXT_PUBLIC_APP_URL` are overridden per-process to the active `cloudflared` HTTPS URL (`https://<subdomain>.trycloudflare.com`) without modifying committed files.

---

## 1. Phase 2 — Order of Execution

1. **Seed DRAFT campaigns A, B, C & dry-run render** (stops before `start`):
   ```bash
   APP_PUBLIC_URL="$TUNNEL_URL" NEXT_PUBLIC_APP_URL="$TUNNEL_URL" npx tsx scripts/uat_unsubscribe_live.ts seed --step2-delay-min 25 --valid-until "18:00 IST"
   ```
2. **Launch A, B, and C** (after notifying the team and confirming the exact 12 emails):
   ```bash
   APP_PUBLIC_URL="$TUNNEL_URL" NEXT_PUBLIC_APP_URL="$TUNNEL_URL" npx tsx scripts/uat_unsubscribe_live.ts start --confirm-recipients "<exact-12-emails>" --told-team
   ```
3. **Run Scoped Dispatch Loop** (runs every ~20s across A, B, C until all steps send or skip; `Ctrl+C` safe):
   ```bash
   APP_PUBLIC_URL="$TUNNEL_URL" NEXT_PUBLIC_APP_URL="$TUNNEL_URL" npx tsx scripts/uat_unsubscribe_live.ts dispatch-loop
   ```
4. **Team Actions & Fallback Header POST:**
   - **A (Native button):** `aidev`, `shubhodeep`, `nibhi` -> click Gmail native Unsubscribe (or run `post-header --recipient <label>` if not shown).
   - **B (Body link):** `nr`, `mithul` -> click body link & confirm; `harika` -> click body link, confirm, then click **Re-subscribe** (note: `recordWorkspaceUnsubscribe` marks A/B/C enrollments `unsubscribed`, and `recordWorkspaceResubscribe` clears `global_blocklist` for *new* enrollments without auto-resuming paused sequences, so `harika` does NOT receive C step 2).
   - **C (Native button / Body link):** `itachi`, `aqib` -> native button (or `post-header`); `abeer`, `vishaka` -> body link & confirm.
   - **Control:** `manish`, `yash` -> click nothing (must receive C step 2).
   - Fallback commands if native button is absent:
     ```bash
     APP_PUBLIC_URL="$TUNNEL_URL" NEXT_PUBLIC_APP_URL="$TUNNEL_URL" npx tsx scripts/uat_unsubscribe_live.ts headers --recipient <label>
     APP_PUBLIC_URL="$TUNNEL_URL" NEXT_PUBLIC_APP_URL="$TUNNEL_URL" npx tsx scripts/uat_unsubscribe_live.ts post-header --recipient <label>
     ```
5. **Verify Per-Recipient Status & Invariants:**
   ```bash
   APP_PUBLIC_URL="$TUNNEL_URL" NEXT_PUBLIC_APP_URL="$TUNNEL_URL" npx tsx scripts/uat_unsubscribe_live.ts status
   ```

---

## 2. Phase 3 — UI Visibility Checks (Headed Playwright)
Sign in manually when prompted, then capture screenshots and confirm UI counts equal `status`:
- Campaign Leads table (`Unsubscribed` badge + source/time tooltip) for A, B, and C.
- Leads CRM filtered by `Unsubscribed`.
- Analytics tiles for A, B, and C.
- Blocklist view (`Source`, `Campaign`, `Unsubscribed` columns).

---

## 3. Cleanup (Dry-Run First, Then Apply)
```bash
# Dry-run: list exact IDs + naveenr.aidev@gmail.com Unibox threads
npx tsx scripts/uat_unsubscribe_live.ts cleanup

# Delete tracked UAT campaign/lead/attempt IDs + unsubscribe rows
npx tsx scripts/uat_unsubscribe_live.ts cleanup --apply --remove-suppressions

# Optionally delete inbound Unibox threads for naveenr.aidev@gmail.com
npx tsx scripts/uat_unsubscribe_live.ts cleanup --apply --remove-suppressions --delete-threads
```
