/**
 * WhatsApp's scheduled work, run from the cron tick:
 *   1. send due campaign steps (lib/whatsapp/campaigns.ts)
 *   2. every connected number, at most once an hour: refresh template approvals from Meta (Meta sends
 *      template updates to the shared app's main webhook, the HR app's, so they never arrive here),
 *      the number's quality rating and daily messaging tier, and check its messages still come to
 *      this app. A number whose webhook was moved is flagged for a person to reconnect; it isn't
 *      taken back automatically, since another ScalePods tool may have taken it on purpose. The same
 *      check re-reads the account's review, business verification and payment method, so a payment
 *      method added later in WhatsApp Manager shows up without reconnecting.
 *   3. templates waiting for Meta's review are re-read every 5 minutes. Meta always sends template
 *      status webhooks to the app's default callback (the HR app's); overrides can't move them
 *      (Meta, "Webhook overrides"), so asking Meta is the only way the sales app learns of a decision.
 *   4. AI replies a trigger delayed go out once due (lib/whatsapp/ai-drafts.ts).
 */
import { sendDueDrafts } from "./ai-drafts";
import { db } from "@/lib/supabase/admin";
import { connectionToken, type WhatsAppConnectionRow } from "./connections";
import { saveTemplates } from "./connect";
import { getNumberWebhookOverride, graph, readMessagingLimit, salesWebhookUrl } from "./meta";
import { fetchWabaTemplateStatuses } from "./templates";
import { fetchWabaPaymentStatus } from "./payment";
import { runWhatsAppCampaignPass } from "./campaigns";

const CHECK_EVERY_MS = 60 * 60_000;
const MAX_CHECKS_PER_TICK = 20;
const PENDING_EVERY_MS = 5 * 60_000;

export async function checkConnection(conn: WhatsAppConnectionRow): Promise<{ ok: boolean; issue?: string }> {
    const token = await connectionToken(conn);
    const now = new Date().toISOString();
    if (!token) return { ok: false, issue: "token_unreadable" };
    const patch: Record<string, unknown> = { checked_at: now, updated_at: now };
    let issue: string | undefined;
    try {
        const info = await graph<{ quality_rating?: string; display_phone_number?: string; verified_name?: string }>(
            `${encodeURIComponent(conn.phone_number_id)}?fields=quality_rating,display_phone_number,verified_name`,
            token,
        );
        if (info.quality_rating) patch.quality_rating = info.quality_rating;
        const limit = await readMessagingLimit(conn.phone_number_id, token);
        if (limit) patch.messaging_limit_tier = limit;
        if (info.display_phone_number) patch.display_phone_number = info.display_phone_number;
        if (info.verified_name) patch.verified_name = info.verified_name;

        const current = await getNumberWebhookOverride(conn.phone_number_id, token);
        const ours = conn.webhook_url || salesWebhookUrl();
        if (current !== ours) {
            issue = "webhook_moved";
            patch.status = "error";
            patch.last_error = "Replies to this number no longer come to the sales app. Use Repair on the WhatsApp settings page, or connect it again.";
        } else if (conn.status === "error" && /no longer come/.test(conn.last_error || "")) {
            patch.status = "active";
            patch.last_error = null;
        }

        const live = await fetchWabaTemplateStatuses({ wabaId: conn.waba_id, accessToken: token });
        await saveTemplates(conn.workspace_id, conn.id, live.templates);

        const account = await fetchWabaPaymentStatus({ wabaId: conn.waba_id, accessToken: token }).catch(() => null);
        if (account && !account.error) {
            // a person's "I've added it" stands until Meta's own reading confirms or the account changes
            const manual = (conn.payment as any)?.verification_method === "manual_confirm" && !account.has_payment_method;
            patch.payment = {
                ...(conn.payment || {}),
                ...account,
                ...(manual ? { has_payment_method: true, verification_method: "manual_confirm", manually_confirmed_at: (conn.payment as any).manually_confirmed_at } : {}),
            };
        }
    } catch (e: any) {
        issue = issue || "meta_error";
        patch.last_error = `Couldn't check the number with Meta: ${String(e?.message || "unknown error").slice(0, 300)}`;
    }
    await db.update(`whatsapp_connections?id=eq.${encodeURIComponent(conn.id)}`, patch).catch(() => undefined);
    return { ok: !issue, issue };
}

export async function runWhatsAppTick(opts: { deadlineMs?: number } = {}) {
    const deadline = opts.deadlineMs ?? Date.now() + 90_000;
    let partial = false;
    const campaigns = await runWhatsAppCampaignPass({ deadlineMs: deadline - 15_000 }).catch((e) => ({ error: String(e?.message || e) }));
    // AI replies held back by a trigger's delay
    const scheduled = await sendDueDrafts().catch((e) => ({ error: String(e?.message || e) }));

    const staleBefore = new Date(Date.now() - CHECK_EVERY_MS).toISOString();
    const conns = await db
        .get<WhatsAppConnectionRow[]>(
            `whatsapp_connections?status=in.(active,error)&or=(checked_at.is.null,checked_at.lt.${encodeURIComponent(staleBefore)})&order=checked_at.asc.nullsfirst&limit=${MAX_CHECKS_PER_TICK}`,
        )
        .catch(() => [] as WhatsAppConnectionRow[]);
    const checks: Record<string, string> = {};
    for (const c of conns) {
        if (Date.now() > deadline) {
            partial = true;
            break;
        }
        const r = await checkConnection(c);
        checks[c.id] = r.ok ? "ok" : r.issue || "issue";
    }
    let pending: { checked: number } | { error: string } | null = null;
    if (Date.now() < deadline) {
        pending = await refreshPendingTemplates(deadline).catch((e) => ({ error: String(e?.message || e) }));
    } else {
        partial = true;
    }
    return { campaigns, scheduled, checks, pending, partial };
}

/** Re-reads templates still in Meta's review, at most every 5 minutes per number. */
export async function refreshPendingTemplates(deadline = Date.now() + 30_000) {
    const before = new Date(Date.now() - PENDING_EVERY_MS).toISOString();
    const rows = await db
        .get<{ connection_id: string }[]>(`whatsapp_templates?status=in.(PENDING,IN_APPEAL)&synced_at=lt.${encodeURIComponent(before)}&select=connection_id&limit=200`)
        .catch(() => [] as { connection_id: string }[]);
    const ids = [...new Set(rows.map((r) => r.connection_id))].slice(0, MAX_CHECKS_PER_TICK);
    if (!ids.length) return { checked: 0 };
    const conns = await db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?id=in.(${ids.map(encodeURIComponent).join(",")})&status=in.(active,error)&select=*`);
    let checked = 0;
    for (const conn of conns) {
        if (Date.now() > deadline) break;
        const token = await connectionToken(conn);
        if (!token) continue;
        const live = await fetchWabaTemplateStatuses({ wabaId: conn.waba_id, accessToken: token }).catch(() => null);
        if (live) {
            await saveTemplates(conn.workspace_id, conn.id, live.templates);
            checked++;
        }
    }
    return { checked };
}
