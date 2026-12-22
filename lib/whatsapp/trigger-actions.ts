/**
 * Helpers for WhatsApp reply trigger actions ("template" and "schedule_followup"):
 * daily messaging-tier limit checks, 24-hour customer service window checks,
 * and approved template resolution + variable substitution.
 */
import { db, eq } from "@/lib/supabase/admin";
import { dailyLimitForTier } from "./campaigns";
import { defaultOf, type WhatsAppConnectionRow } from "./connections";
import { cleanValue, fillTemplate, renderText, type LeadLike } from "./variables";

const WINDOW_MS = 24 * 3600_000;

export type TriggerTemplatePayload = {
    name: string;
    language: string;
    bodyParams: string[];
};

export type FollowupPlan =
    | { ok: true; useTemplate: boolean; sendAtIso: string; windowOpenAtSend: boolean }
    | { ok: false; reason: "followup_requires_template"; sendAtIso: string };

/** Remaining business-initiated template sends allowed for a connection tier in the last 24h. */
export function computeDailyLimitRemaining(tier: string | null | undefined, usedLast24h: number): number {
    return Math.max(0, dailyLimitForTier(tier) - Math.max(0, usedLast24h));
}

/** True when Meta's 24-hour customer service window will still be open at `sendAtMs`. */
export function willWindowBeOpenAt(lastInboundIso: string | null | undefined, sendAtMs: number): boolean {
    if (!lastInboundIso) return false;
    const lastMs = Date.parse(lastInboundIso);
    if (!Number.isFinite(lastMs)) return false;
    return sendAtMs >= lastMs && sendAtMs - lastMs < WINDOW_MS;
}

/**
 * Decide whether a scheduled follow-up can be queued and whether it must use an approved template.
 * Outside the 24h customer service window, Meta only delivers approved templates.
 */
export function decideScheduledFollowupPlan(opts: {
    delayMinutes: number;
    lastInboundAt: string | null | undefined;
    nowMs?: number;
    template?: TriggerTemplatePayload | null;
}): FollowupPlan {
    const nowMs = opts.nowMs ?? Date.now();
    const delayMs = Math.max(1, opts.delayMinutes || 0) * 60_000;
    const sendAtMs = nowMs + delayMs;
    const sendAtIso = new Date(sendAtMs).toISOString();
    const windowOpenAtSend = willWindowBeOpenAt(opts.lastInboundAt, sendAtMs);

    if (opts.template) {
        return { ok: true, useTemplate: true, sendAtIso, windowOpenAtSend };
    }
    if (!windowOpenAtSend) {
        return { ok: false, reason: "followup_requires_template", sendAtIso };
    }
    return { ok: true, useTemplate: false, sendAtIso, windowOpenAtSend };
}

/** Fill template body parameters using the same variable substitution rules as WhatsApp campaigns. */
export function buildTemplateBodyParams(
    rawParams: string[] | undefined,
    bodyText: string | null | undefined,
    lead: LeadLike | null | undefined,
): { bodyParams: string[]; bodyPreview: string } {
    const placeholderMatches = (bodyText ?? "").match(/\{\{\d+\}\}/g) ?? [];
    const expectedCount = placeholderMatches.reduce((max, token) => {
        const n = Number(token.slice(2, -2));
        return Number.isFinite(n) && n > max ? n : max;
    }, 0);
    const source = rawParams ?? [];
    const count = Math.max(source.length, expectedCount);
    const bodyParams: string[] = [];
    for (let i = 0; i < count; i++) {
        const rendered = cleanValue(renderText(source[i] ?? "", lead ?? {}));
        bodyParams.push(rendered || "-");
    }
    const bodyPreview = bodyText
        ? fillTemplate(bodyText, bodyParams)
        : `[template] ${bodyParams.join(" | ")}`.trim();
    return { bodyParams, bodyPreview };
}

/** Check how many template sends remain in the last 24h for the workspace's active WhatsApp number. */
export async function dailyLimitRemaining(
    workspaceId: string,
    connectionId?: string | null,
): Promise<{ remaining: number; connectionId: string | null }> {
    const conns = await db
        .get<WhatsAppConnectionRow[]>(
            `whatsapp_connections?workspace_id=${eq(workspaceId)}&status=eq.active&select=*&order=connected_at.desc`,
        )
        .catch(() => [] as WhatsAppConnectionRow[]);
    const conn = connectionId ? (conns.find((c) => c.id === connectionId) ?? defaultOf(conns)) : defaultOf(conns);
    if (!conn) return { remaining: 0, connectionId: null };
    const since = new Date(Date.now() - WINDOW_MS).toISOString();
    const used = await db
        .count(
            `channel_messages?connection_id=${eq(conn.id)}&channel=eq.whatsapp&direction=eq.outbound&message_type=eq.template&sent_at=gte.${encodeURIComponent(since)}`,
        )
        .catch(() => 0);
    return {
        remaining: computeDailyLimitRemaining(conn.messaging_limit_tier, used),
        connectionId: conn.id,
    };
}

/** Look up an APPROVED workspace WhatsApp template and substitute lead variables into its body params. */
export async function resolveTriggerTemplate(opts: {
    workspaceId: string;
    templateName?: string | null;
    templateLanguage?: string | null;
    templateParams?: string[];
    lead?: LeadLike | null;
}): Promise<
    | { ok: true; template: TriggerTemplatePayload; bodyPreview: string }
    | { ok: false; reason: "template_not_configured" | "template_not_approved" }
> {
    const name = opts.templateName?.trim();
    if (!name) return { ok: false, reason: "template_not_configured" };

    const langFilter = opts.templateLanguage?.trim() ? `&language=${eq(opts.templateLanguage.trim())}` : "";
    const rows = await db
        .get<Array<{ name: string; language: string; status: string; body_text: string | null }>>(
            `whatsapp_templates?workspace_id=${eq(opts.workspaceId)}&name=${eq(name)}${langFilter}&status=eq.APPROVED&select=name,language,status,body_text&limit=1`,
        )
        .catch(() => []);
    const tpl = rows[0];
    if (!tpl) return { ok: false, reason: "template_not_approved" };

    const { bodyParams, bodyPreview } = buildTemplateBodyParams(opts.templateParams, tpl.body_text, opts.lead);
    return {
        ok: true,
        template: {
            name: tpl.name,
            language: tpl.language || "en",
            bodyParams,
        },
        bodyPreview,
    };
}
