"use client";

/** What the screens that add leads to a campaign share. */
export type CampaignChoice = { id: string; name: string; status: string; channel: "email" | "whatsapp"; outreach_id: string | null };
export type Added = { added: number; message: string; running: boolean };

export async function call<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.error) throw new Error(body?.error || `Request failed (${res.status})`);
    return body as T;
}

export const addToCampaign = (campaignId: string, leadIds: string[]) =>
    call<Added>("/api/outreach/enrol", { method: "POST", body: JSON.stringify({ campaign_id: campaignId, lead_ids: leadIds.slice(0, 5000) }) });

export const campaignLabel = (c: CampaignChoice) => `${c.channel === "email" ? "Email" : "WhatsApp"} · ${c.name}${c.status === "active" ? " (running)" : ""}`;

/** Leads picked on the Leads page, carried to the Outreach setup. */
export const PICKED_KEY = "outreach.picked";
