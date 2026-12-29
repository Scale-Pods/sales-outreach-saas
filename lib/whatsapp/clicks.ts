/**
 * Counting who clicked a website button. The template at Meta holds `https://<this app>/w/{{1}}`; each
 * message gets its own code, saved in whatsapp_links with where it leads, and app/w/[token] sends the
 * person on and counts the opening.
 */
import crypto from "node:crypto";
import { db, eq } from "@/lib/supabase/admin";

/** The app's public https address, or null when there is none to give Meta (a local run). */
export function clickBase(origin?: string | null): string | null {
    const base = (process.env.NEXT_PUBLIC_APP_URL || process.env.WHATSAPP_WEBHOOK_BASE_URL || origin || "").replace(/\/$/, "");
    return /^https:\/\/[^/\s]+$/.test(base) ? base : null;
}

export const newLinkToken = () => crypto.randomBytes(9).toString("base64url");

/** Programs that open links to draw a preview or to scan them: not a person's click. */
export const isRobot = (userAgent: string | null | undefined) => !userAgent || /bot\b|bots?\/|crawler|spider|facebookexternalhit|preview|WhatsApp\/|curl|wget|python-requests|HeadlessChrome|Slackbot|SkypeUriPreview/i.test(userAgent);

export type LinkFor = { workspaceId: string; contact: string; leadId?: string | null; campaignId?: string | null; campaignLeadId?: string | null; stepOrder?: number | null };

/** Saves one code per counted button. Throws when they can't be saved: the message must not go with a dead link. */
export async function createLinks(who: LinkFor, destinations: Record<number, string>): Promise<Record<number, string>> {
    const tokens: Record<number, string> = {};
    const rows = Object.entries(destinations).map(([button, url]) => {
        const token = newLinkToken();
        tokens[Number(button)] = token;
        return {
            token,
            workspace_id: who.workspaceId,
            url,
            contact: who.contact,
            lead_id: who.leadId ?? null,
            campaign_id: who.campaignId ?? null,
            campaign_lead_id: who.campaignLeadId ?? null,
            step_order: who.stepOrder ?? null,
        };
    });
    await db.insert("whatsapp_links", rows);
    return tokens;
}

export type ClickRow = { contact: string | null; campaign_lead_id: string | null; step_order: number | null; first_clicked_at: string | null };

/** The counted links of a campaign that were opened. Empty before the table exists. */
export async function campaignClicks(campaignId: string): Promise<ClickRow[]> {
    const rows: ClickRow[] = [];
    for (let offset = 0; offset < 20_000; offset += 1000) {
        const page = await db
            .get<ClickRow[]>(`whatsapp_links?campaign_id=${eq(campaignId)}&clicks=gt.0&select=contact,campaign_lead_id,step_order,first_clicked_at&order=token.asc&limit=1000&offset=${offset}`)
            .catch(() => [] as ClickRow[]);
        rows.push(...page);
        if (page.length < 1000) break;
    }
    return rows;
}
