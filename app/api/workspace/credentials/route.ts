import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import Anthropic from "@anthropic-ai/sdk";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { DELETE as voiceDELETE, POST as voicePOST } from "@/app/api/voice/credentials/route";
import { assertInput } from "@/lib/validation/input";

/**
 * Every integration key of the workspace (SMTP, OpenAI, Meta WhatsApp, Vapi, Twilio…), encrypted in
 * Supabase Vault through voice_set_credential. The browser only ever receives masked values.
 *   GET                                               → { records: { [provider]: Record }, all: Record[] }
 *   POST { provider, values, account?, publicKeys?, label? } → save (blank fields keep the saved value)
 *   DELETE ?provider=x[&label=y]                      → remove
 */
type Row = { provider: string; label: string; status: string; public_meta: Record<string, any>; verified_at: string | null; created_at: string };

const PROVIDER = /^[a-z0-9_]{2,40}$/;

/** Lists models with the key: proves it is valid without spending tokens. */
async function verifyAiKey(provider: "anthropic" | "openai", apiKey: string, model = "") {
    if (provider === "anthropic") {
        try {
            const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 15_000 });
            await client.models.list({ limit: 1 });
            if (model) {
                await client.models.retrieve(model).catch((e: unknown) => {
                    if (e instanceof Anthropic.NotFoundError) throw new HttpError(400, `Your Anthropic account can't use ${model}. Pick another model.`);
                    throw e;
                });
            }
        } catch (e) {
            if (e instanceof HttpError) throw e;
            if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new HttpError(400, "Anthropic rejected this key. Create one at console.anthropic.com → API keys.");
            if (e instanceof Anthropic.APIError) throw new HttpError(400, `Anthropic: ${e.message}`);
            throw new HttpError(502, "Could not reach Anthropic to check the key.");
        }
        return;
    }
    const res = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res) throw new HttpError(502, "Could not reach OpenAI to check the key.");
    if (res.status === 401 || res.status === 403) throw new HttpError(400, "OpenAI rejected this key. Create one at platform.openai.com → API keys.");
    if (!res.ok) throw new HttpError(400, `OpenAI returned HTTP ${res.status}`);
    if (model) {
        const list = (await res.json().catch(() => ({}))) as { data?: { id: string }[] };
        const ids = (list.data ?? []).map((m) => m.id);
        if (ids.length && !ids.includes(model)) throw new HttpError(400, `Your OpenAI account can't use ${model}. Pick another model.`);
    }
}
const mask = (v: string) => (!v ? "" : v.length <= 8 ? "••••••••" : `${v.slice(0, 4)}••••••${v.slice(-4)}`);
const cleanLabel = (l: unknown) => (typeof l === "string" && l.trim() ? l.trim().slice(0, 120) : "default");

function view(r: Row) {
    const m = r.public_meta ?? {};
    const account =
        m.account ??
        (r.provider === "vapi" && m.assistants !== undefined
            ? `${m.assistants} assistants · ${m.phoneNumbers} numbers`
            : r.provider === "twilio"
              ? m.friendlyName ?? m.accountType
              : r.provider === "dialnexa" && m.phoneNumbers !== undefined
                ? `${m.phoneNumbers} numbers`
                : r.provider === "maqsam"
                  ? m.phoneNumber
                  : undefined);
    return {
        provider: r.provider,
        label: r.label,
        status: r.status === "connected" ? "connected" : "error",
        account: account ?? undefined,
        values: (m.fields ?? {}) as Record<string, string>, // non-secret fields only
        masked: (m.masked ?? (m.last4 ? { apiKey: `••••${m.last4}` } : {})) as Record<string, string>,
        connectedAt: m.connectedAt ?? r.verified_at ?? r.created_at,
    };
}

export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    const rows = await db.get<Row[]>(`workspace_credentials?workspace_id=${eq(s.workspaceId)}&select=provider,label,status,public_meta,verified_at,created_at&order=created_at.asc`);
    const all = rows.map(view);
    const records: Record<string, ReturnType<typeof view>> = {};
    for (const r of all) if (r.label === "default" || !records[r.provider]) records[r.provider] = r;
    return { records, all };
});

export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const body = (await req.json().catch(() => ({}))) as { provider?: string; values?: Record<string, string>; account?: string; publicKeys?: string[]; label?: string };
    const provider = String(body.provider || "");
    if (!PROVIDER.test(provider)) throw new HttpError(400, "Unknown integration");

    // Vapi / Twilio / Dialnexa / Maqsam are verified with the provider and stored in the format the n8n workflows read
    if (["vapi", "twilio", "dialnexa", "maqsam"].includes(provider)) {
        return voicePOST(new Request(req.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, values: body.values ?? {} }) }), undefined as never);
    }

    assertInput(body, { names: { label: "Label" } });

    // AI key for call analysis: check it really works before saving
    if (provider === "anthropic" || provider === "openai") {
        const apiKey = String(body.values?.apiKey || "").trim();
        if (apiKey) await verifyAiKey(provider, apiKey, String(body.values?.model || "").trim());
    }

    const label = cleanLabel(body.label);
    const incoming = Object.fromEntries(
        Object.entries(body.values ?? {})
            .filter(([k, v]) => /^[A-Za-z0-9_]{1,64}$/.test(k) && typeof v === "string" && v.trim() !== "")
            .map(([k, v]) => [k, String(v).trim().slice(0, 4000)]),
    );
    const existing = (await db.rpc<Record<string, string> | null>("voice_get_credential", { p_workspace_id: s.workspaceId, p_provider: provider, p_label: label }).catch(() => null)) ?? {};
    const merged = { ...existing, ...incoming };
    if (!Object.keys(merged).length && !body.account) throw new HttpError(400, "Fill in the fields first");

    const publicKeys = new Set((body.publicKeys ?? []).filter((k) => typeof k === "string"));
    const fields: Record<string, string> = {};
    const masked: Record<string, string> = {};
    for (const [k, v] of Object.entries(merged)) {
        if (publicKeys.has(k)) fields[k] = v;
        else masked[k] = mask(v);
    }
    const meta = { account: body.account ? String(body.account).slice(0, 200) : undefined, fields, masked, connectedAt: new Date().toISOString() };
    try {
        await db.rpc("voice_set_credential", { p_workspace_id: s.workspaceId, p_provider: provider, p_secret: merged, p_meta: meta, p_label: label });
    } catch (e) {
        if (e instanceof SupabaseError && /check constraint|provider_check/i.test(e.message)) {
            throw new HttpError(503, "Run supabase/migrations/shared/20261201_workspace_settings.sql in the Supabase SQL editor so this integration can be saved.");
        }
        throw e;
    }
    // calls of the last 7 days that failed only because no key was saved are analysed now
    if (provider === "anthropic" || provider === "openai") {
        const since = new Date(Date.now() - 7 * 86400_000).toISOString();
        await db
            .update(`voice_calls?workspace_id=${eq(s.workspaceId)}&analysis_status=eq.failed&analysis_error=like.No%20AI%20key*&ended_at=gte.${since}`, { analysis_status: "pending", analysis_error: null })
            .catch(() => undefined);
    }
    return { ok: true };
});

export const DELETE = handle(async (req) => {
    const s = await requireRealWorkspace();
    const sp = new URL(req.url).searchParams;
    const provider = sp.get("provider") || "";
    if (!PROVIDER.test(provider)) throw new HttpError(400, "Unknown integration");
    // these also remove what was set up with the provider (webhook, SIP trunk)
    if (provider === "dialnexa" || provider === "maqsam") return voiceDELETE(req, undefined as never);
    await db.rpc("voice_delete_credential", { p_workspace_id: s.workspaceId, p_provider: provider, p_label: cleanLabel(sp.get("label")) });
    return { ok: true };
});
