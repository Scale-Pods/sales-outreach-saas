/**
 * Dialnexa (India): the AI agent and the phone number come from one account.
 * API reference: https://dialnexa.com/docs/api-reference (base https://api.dialnexa.com/v1, Bearer key).
 *
 * Dialnexa calls go through the same pipeline as Vapi calls: they are normalised into the
 * voice_complete_call payload, then analysed, archived and alerted by the engine.
 */
import { randomBytes } from "node:crypto";
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { assertCanAddNumber } from "@/lib/platform/plan";
import { storedCredential } from "@/lib/voice/vapi/server";
import { publicAppUrl } from "@/lib/voice/engine/config";
import { buildVapiAssistant, fillAgentVariables } from "@/lib/voice/agents/agent";
import type { AgentConfig, AgentRow } from "@/lib/voice/agents/agent";
import { isDialnexaAgent } from "@/lib/voice/stack";

const BASE = "https://api.dialnexa.com/v1";

export const dialnexaKey = async (workspaceId: string): Promise<string | null> => (await storedCredential(workspaceId, "dialnexa"))?.apiKey ?? null;

export async function requireDialnexaKey(workspaceId: string) {
    const key = await dialnexaKey(workspaceId);
    if (!key) throw new HttpError(400, "Connect your Dialnexa API key first (Agent studio → Setup).");
    return key;
}

export type DnxResponse = { status: number; body: any };

/** Raw request that never throws (status 0 = could not reach Dialnexa). */
export async function dialnexaRequest(key: string, path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<DnxResponse> {
    try {
        const r = await fetch(`${BASE}${path}`, {
            method: init.method ?? "GET",
            headers: { Authorization: `Bearer ${key}`, ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
            signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
            cache: "no-store",
        });
        const text = await r.text();
        let body: any = null;
        try {
            body = text ? JSON.parse(text) : null;
        } catch {
            body = { message: text.slice(0, 200) };
        }
        return { status: r.status, body };
    } catch {
        return { status: 0, body: null };
    }
}

export const dialnexaMessage = (r: DnxResponse) => {
    const m = r.body?.message ?? r.body?.errors?.[0];
    return (Array.isArray(m) ? m.join("; ") : typeof m === "string" ? m : "") || (r.status ? `HTTP ${r.status}` : "could not be reached");
};

/** Most endpoints wrap the result in { success, data }; calls, voices and LLMs answer with the value itself. */
const unwrap = (body: any) => (body && typeof body === "object" && "success" in body && "data" in body ? body.data : body);

export async function dialnexa<T = any>(key: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const r = await dialnexaRequest(key, path, init);
    if (r.status >= 200 && r.status < 300) return unwrap(r.body) as T;
    if (r.status === 401) throw new HttpError(400, "Dialnexa rejected the API key. Copy it again from Dialnexa → Settings → API Keys.");
    throw new HttpError(!r.status || r.status >= 500 ? 502 : 400, `Dialnexa: ${dialnexaMessage(r)}`);
}

/* ───────── Numbers ───────── */

export type DialnexaNumber = { id: string; number: string; name: string | null; provider: "dialnexa"; assistantId: string | null; outboundAgentId?: string | null; inboundAgentId?: string | null; status: string | null; shared: boolean };

export async function listDialnexaNumbers(key: string): Promise<DialnexaNumber[]> {
    const data = await dialnexa<any>(key, "/organization-phone-numbers?limit=100");
    const items: any[] = Array.isArray(data) ? data : (data?.items ?? []);
    return items
        .filter((n) => n?.id && !n.is_deleted)
        .map((n) => {
            const code = String(n.country_iso ?? "").replace(/\D/g, "");
            const digits = String(n.phone_number ?? "").replace(/[^\d+]/g, "");
            return {
                id: n.id,
                number: digits.startsWith("+") ? digits : `+${code}${digits}`,
                name: n.nickname || null,
                provider: "dialnexa" as const,
                assistantId: n.outbound_agent_id || n.outbound_agent_ids?.[0] || n.inbound_agent_id || null,
                outboundAgentId: n.outbound_agent_id || n.outbound_agent_ids?.[0] || null,
                inboundAgentId: n.inbound_agent_id || n.inbound_agent_ids?.[0] || null,
                status: n.status ?? null,
                shared: !!n.shared_outbound,
            };
        });
}

/** Links a number to an agent. Already linked to this agent counts as done. */
export async function attachNumber(key: string, agentId: string, phoneId: string, direction: "inbound" | "outbound", move = true) {
    const r = await dialnexaRequest(key, `/agents/${encodeURIComponent(agentId)}/phone-numbers`, { method: "POST", body: { phone_number_id: phoneId, direction, move } });
    if (r.status >= 200 && r.status < 300) return;
    if (r.status === 409 && /already linked/i.test(dialnexaMessage(r))) return;
    throw new HttpError(400, `Dialnexa could not attach the number: ${dialnexaMessage(r)}`);
}

/**
 * Links the number to an agent for incoming calls and checks Dialnexa really shows it: if not, it is unlinked and linked
 * once more, and a clear error is raised when it still does not stick.
 */
export async function attachInboundVerified(key: string, agentId: string, phoneId: string) {
    const seen = async () => (await listDialnexaNumbers(key)).find((n) => n.id === phoneId);
    await attachNumber(key, agentId, phoneId, "inbound");
    let n = await seen();
    if (n && n.inboundAgentId === agentId) return;
    await dialnexaRequest(key, `/agents/${encodeURIComponent(agentId)}/phone-numbers/${encodeURIComponent(phoneId)}`, { method: "DELETE" });
    await attachNumber(key, agentId, phoneId, "inbound");
    n = await seen();
    if (n && n.inboundAgentId && n.inboundAgentId !== agentId) {
        throw new HttpError(400, `Dialnexa did not link the number for incoming calls: it still shows another agent (${n.inboundAgentId}) there. Open the number in Dialnexa and remove that link, then deploy again.`);
    }
    if (n && !n.inboundAgentId) throw new HttpError(400, "Dialnexa accepted the request but still shows no incoming agent on this number. Try deploying again; if it repeats, the number may not allow incoming calls (shared or not yet approved).");
}

export const detachNumber = (key: string, agentId: string, phoneId: string) => dialnexa(key, `/agents/${encodeURIComponent(agentId)}/phone-numbers/${encodeURIComponent(phoneId)}`, { method: "DELETE" });

/** The plan's number limit counts numbers that have an agent; a number already in use stays free to edit. */
export async function assertDialnexaNumberAllowed(workspaceId: string, numbers: DialnexaNumber[], phoneId: string) {
    const found = numbers.find((n) => n.id === phoneId);
    if (!found) throw new HttpError(400, "That number is not in your Dialnexa account.");
    if (!found.assistantId) await assertCanAddNumber(workspaceId, numbers.filter((n) => n.assistantId).length);
    return found;
}

/** The agent answers and places calls on this number (shared numbers can only place calls). */
export async function useNumberFor(key: string, agentId: string, number: DialnexaNumber) {
    await attachNumber(key, agentId, number.id, "outbound");
    if (!number.shared) await attachNumber(key, agentId, number.id, "inbound");
}

/* ───────── Wallet, and buying a number from ScalePods ───────── */
/*
 * Dialnexa has no API for sign-up, KYC or topping up the wallet: those stay in its dashboard.
 * What it does offer is the wallet balance, a number search and a purchase (which needs an approved KYC).
 */

export type DialnexaWallet = { balanceInr: number; expiringSoonInr: number; nextExpiryAt: string | null };

/** The wallet in rupees; null when the account has no wallet yet. */
export async function dialnexaWallet(key: string): Promise<DialnexaWallet | null> {
    const r = await dialnexaRequest(key, "/billing/wallet");
    if (r.status === 404) return null;
    if (r.status === 401) throw new HttpError(400, "Dialnexa rejected the API key. Connect it again.");
    if (r.status < 200 || r.status >= 300) throw new HttpError(!r.status || r.status >= 500 ? 502 : 400, `Dialnexa: ${dialnexaMessage(r)}`);
    const d = unwrap(r.body);
    return { balanceInr: Number(d?.balance_inr) || 0, expiringSoonInr: Number(d?.expiring_soon_inr) || 0, nextExpiryAt: d?.next_expiry_at ?? null };
}

export type DialnexaCountry = { iso: string; name: string; providerId: string; /** Dialnexa's reference rental price (credit_cost) for a number here; a purchase is charged the rate in the account's billing plan */ rental: string | null };

/** The pricing rows Dialnexa lists, however the account wraps them. */
async function pricingRows(key: string): Promise<any[]> {
    const data = await dialnexa<any>(key, "/phone-number-pricing");
    return Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : Array.isArray(data?.data) ? data.data : [];
}

const PLIVO_PROVIDER_FALLBACK = "mh00mke5j83neo";

export type DialnexaProvider = { id: string; name: string; kind: "plivo" | "vobiz" | "other" };

/** The telephony providers in Dialnexa's price list. Plivo numbers are searched here; Vobiz (India) numbers are picked from Dialnexa's own Vobiz inventory. */
export async function dialnexaProviders(key: string): Promise<DialnexaProvider[]> {
    const rows = await pricingRows(key);
    const byId = new Map<string, DialnexaProvider>();
    for (const p of rows) {
        const id = String(p?.telephony_provider_id ?? p?.telephonyProviderId ?? p?.telephonyProvider?.id ?? "");
        if (!id || byId.has(id)) continue;
        const meta = JSON.stringify(p.telephonyProvider ?? {});
        const kind = /vobiz/i.test(meta) ? "vobiz" : /plivo/i.test(meta) ? "plivo" : "other";
        const name = String(p.telephonyProvider?.name ?? p.telephonyProvider?.display_name ?? p.telephonyProvider?.provider ?? (kind === "other" ? "Other provider" : kind[0].toUpperCase() + kind.slice(1)));
        byId.set(id, { id, name, kind });
    }
    if (![...byId.values()].some((x) => x.kind === "plivo")) byId.set(PLIVO_PROVIDER_FALLBACK, { id: PLIVO_PROVIDER_FALLBACK, name: "Plivo", kind: "plivo" });
    return [...byId.values()].sort((a, b) => (a.kind === "plivo" ? -1 : b.kind === "plivo" ? 1 : 0));
}

/** Plivo numbers in Dialnexa's dashboard are India and the US: offered even when the price list is short. */
const MORE_COUNTRIES: [string, string][] = [["IN", "India"], ["US", "United States"]];

/** Countries Dialnexa sells numbers in, with the telephony provider id the purchase needs (India first). */
export async function dialnexaCountries(key: string): Promise<DialnexaCountry[]> {
    const rows = await pricingRows(key);
    const byIso = new Map<string, DialnexaCountry & { plivo: boolean }>();
    const money = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? String(Math.round(n * 100) / 100) : null; };
    for (const p of rows) {
        const iso = String(p?.country_iso ?? p?.countryISO ?? p?.country_code ?? "").toUpperCase();
        const providerId = String(p?.telephony_provider_id ?? p?.telephonyProviderId ?? p?.telephonyProvider?.id ?? "");
        if (!/^[A-Z]{2,3}$/.test(iso) || !providerId) continue;
        // the number search lists Plivo numbers, so a Plivo provider id is the one to buy with
        const plivo = /plivo/i.test(JSON.stringify(p.telephonyProvider ?? {}));
        const current = byIso.get(iso);
        if (!current || (plivo && !current.plivo)) byIso.set(iso, { iso, name: String(p.country_name ?? p.countryName ?? iso), providerId, rental: money(p.credit_cost ?? p.creditCost), plivo });
    }
    // Dialnexa's price list can be short (an account may list only India), but Plivo's inventory search works for many
    // countries and a purchase only needs the Plivo provider id, so the other countries are offered with that id.
    // the Plivo provider id Dialnexa documents (and the HR app uses) when the price list gives none
    const plivoId = [...byIso.values()].find((c) => c.plivo)?.providerId ?? [...byIso.values()][0]?.providerId ?? PLIVO_PROVIDER_FALLBACK;
    if (plivoId) {
        for (const [iso, name] of MORE_COUNTRIES) if (!byIso.has(iso)) byIso.set(iso, { iso, name, providerId: plivoId, rental: null, plivo: true });
    }
    return [...byIso.values()]
        .map(({ plivo: _p, ...c }) => c)
        .sort((a, b) => (a.iso === "IN" ? -1 : b.iso === "IN" ? 1 : a.name.localeCompare(b.name)));
}

/** When the list comes back empty: the field names Dialnexa used (never values), so the cause can be seen. */
export async function dialnexaCountriesProbe(key: string) {
    const rows = await pricingRows(key);
    return { rows: rows.length, fields: rows[0] && typeof rows[0] === "object" ? Object.keys(rows[0]).slice(0, 12) : [] };
}

export type AvailableNumber = { number: string; display: string; type: string; monthlyRate: string; setupRate: string; /** the list rate in rupees (Plivo quotes dollars), about */ monthlyInr: number | null; city: string; voice: boolean };
export type NumberType = "local" | "tollfree" | "mobile";
/** "any" looks in every type at once: many countries (the US and UK, for one) have no mobile numbers to buy. */
export type NumberSearchType = NumberType | "any";

/** A price as plain text ("0.8" not "0.80000"); empty when the search gave none. */
const priceOf = (v: unknown) => {
    const n = Number(v);
    return v === undefined || v === null || v === "" || !Number.isFinite(n) ? "" : String(Math.round(n * 10000) / 10000);
};

export async function searchDialnexaNumbers(key: string, o: { country: string; type: NumberSearchType; region?: string }): Promise<{ numbers: AvailableNumber[]; message: string | null }> {
    if (o.type === "any") {
        const kinds: NumberType[] = ["local", "tollfree", "mobile"];
        const runs = await Promise.allSettled(kinds.map((t) => searchDialnexaNumbers(key, { ...o, type: t })));
        const all = runs.flatMap((r) => (r.status === "fulfilled" ? r.value.numbers : []));
        const numbers = all.filter((n, i) => all.findIndex((x) => x.number === n.number) === i).slice(0, 40);
        // one type failing (the country does not sell it) must not hide the others; only report an error when all of them failed
        const failed = runs.filter((r): r is PromiseRejectedResult => r.status === "rejected");
        if (!numbers.length && failed.length === runs.length) throw failed[0].reason;
        return { numbers, message: numbers.length ? null : "No numbers matched. Try another city, or leave the city empty." };
    }
    const q = new URLSearchParams({ country_iso: o.country, type: o.type });
    if (o.region) q.set("region", o.region);
    const data = await dialnexa<any>(key, `/organization-phone-numbers/plivo-numbers?${q}`);
    const items: any[] = Array.isArray(data?.objects) ? data.objects : [];
    const numbers: AvailableNumber[] = items
        .filter((n) => n?.number && n.voice_enabled !== false)
        .slice(0, 30)
        .map((n) => ({ number: String(n.number), display: `+${String(n.number).replace(/\D/g, "")}`, type: String(n.type ?? o.type), monthlyInr: (() => { const v = Number(n.monthly_rental_rate ?? n.monthlyRentalRate ?? n.rental_rate ?? n.monthly_rate ?? n.price); return Number.isFinite(v) && v > 0 ? Math.round(v * inrPerUsd() * 100) / 100 : null; })(), city: String(n.city ?? n.region ?? n.prefix ?? ""), monthlyRate: priceOf(n.monthly_rental_rate ?? n.monthlyRentalRate ?? n.rental_rate ?? n.monthly_rate ?? n.price), setupRate: priceOf(n.setup_rate ?? n.setupRate ?? n.setup_fee), voice: true }));
    return { numbers, message: numbers.length ? null : ((typeof data?.error === "string" && data.error) || "No numbers matched. Try another type or city.") };
}

/** One purchase at a time per workspace: the call spends the customer's money and cannot be undone here. */
const buying = new Set<string>();

/** Turns Dialnexa's refusal into the thing the customer has to do next. */
function buyFailure(r: DnxResponse): HttpError {
    const m = dialnexaMessage(r);
    if (r.status === 401) return new HttpError(400, "Dialnexa rejected the API key. Connect it again.");
    if (/kyc/i.test(m)) return new HttpError(400, "Dialnexa has not approved your KYC yet. Finish it in Dialnexa (Workspace settings → Telephony → KYC). It usually takes one business day. Then try again.");
    if (/compliance/i.test(m)) return new HttpError(400, "Indian numbers need a compliance ID that Dialnexa support attaches to your account. Ask Dialnexa support for it, then try again.");
    if (/insufficient|wallet|balance/i.test(m)) return new HttpError(400, `Your Dialnexa balance is too low for this number. Add balance in Dialnexa, then try again. (${m})`);
    if (/spend cap/i.test(m)) return new HttpError(400, `This would pass your monthly spend cap in Dialnexa. Raise it under Billing → Balance alerts, then try again. (${m})`);
    return new HttpError(r.status >= 500 || !r.status ? 502 : 400, `Dialnexa: ${m}`);
}

const sameNumber = (a: string, b: string) => a.replace(/\D/g, "") === b.replace(/\D/g, "");

export async function buyDialnexaNumber(workspaceId: string, key: string, o: { phoneNumber: string; countryISO: string; providerId?: string }) {
    const digits = String(o.phoneNumber ?? "").replace(/[^\d]/g, "");
    const iso = String(o.countryISO ?? "").toUpperCase();
    if (!/^[1-9]\d{5,14}$/.test(digits)) throw new HttpError(400, "That phone number is not valid.");
    if (!/^[A-Z]{2}$/.test(iso)) throw new HttpError(400, "Pick a country.");
    if (buying.has(workspaceId)) throw new HttpError(409, "A purchase is already running. Wait for it to finish.");
    buying.add(workspaceId);
    try {
        const owned = (await listDialnexaNumbers(key)).find((n) => sameNumber(n.number, digits));
        if (owned) return { id: owned.id, number: owned.number, status: owned.status ?? "active", already: true };
        const country = (await dialnexaCountries(key)).find((c) => c.iso === iso);
        if (!country) throw new HttpError(400, "Dialnexa does not sell numbers in that country.");
        // a provider the customer picked (Vobiz, India only) must be one Dialnexa lists
        let providerId = country.providerId;
        if (o.providerId) {
            const chosen = (await dialnexaProviders(key)).find((x) => x.id === o.providerId);
            if (!chosen) throw new HttpError(400, "Dialnexa does not list that telephony provider.");
            if (chosen.kind === "vobiz" && iso !== "IN") throw new HttpError(400, "Vobiz numbers are Indian numbers.");
            providerId = chosen.id;
        }
        const r = await dialnexaRequest(key, "/organization-phone-numbers/purchase", { method: "POST", body: { phoneNumber: digits, telephonyProviderId: providerId, countryISO: iso }, timeoutMs: 45_000 });
        if (r.status >= 200 && r.status < 300) {
            const d = unwrap(r.body);
            return { id: (d?.organizationPhoneNumber?.id as string | undefined) ?? null, number: `+${digits}`, status: d?.status === "pending" ? "pending" : "active", already: false };
        }
        if (!r.status || r.status >= 500) {
            // the answer is lost, not the purchase: look before telling the customer anything
            await new Promise((res) => setTimeout(res, 2000));
            const found = (await listDialnexaNumbers(key).catch(() => [])).find((n) => sameNumber(n.number, digits));
            if (found) return { id: found.id, number: found.number, status: found.status ?? "pending", already: false };
            throw new HttpError(502, `Dialnexa did not confirm the purchase (${dialnexaMessage(r)}). Check Phone Numbers in Dialnexa before you try again.`);
        }
        throw buyFailure(r);
    } finally {
        buying.delete(workspaceId);
    }
}

/* ───────── Catalogue (voices, models, languages) ───────── */

export type Option = { id: string; name: string; provider?: string; gender?: string; accent?: string | null; code?: string };
export type DialnexaCatalog = { voices: Option[]; llms: Option[]; languages: Option[] };

/** Lists change rarely and Dialnexa allows 150 requests a minute per endpoint: keep each for a few minutes. */
const catalogCache = new Map<string, { at: number; value: Promise<DialnexaCatalog> }>();
const CATALOG_TTL_MS = 5 * 60_000;

const asList = (v: any): Option[] => (Array.isArray(v) ? v : (v?.items ?? v?.data ?? [])).filter((x: any) => x?.id);

async function loadCatalog(key: string, languageId: string): Promise<DialnexaCatalog> {
    // voices: 50 a page is the most Dialnexa allows; ?language_id keeps only voices that speak that language
    const voices: Option[] = [];
    for (let page = 1; page <= 12; page++) {
        const q = new URLSearchParams({ page: String(page), limit: "50" });
        if (languageId) q.set("language_id", languageId);
        const batch = asList(await dialnexa(key, `/voices?${q}`));
        voices.push(...batch);
        if (batch.length < 50) break;
    }
    const llms: Option[] = [];
    for (let page = 1; page <= 4; page++) {
        const batch = asList(await dialnexa(key, `/llms?page=${page}&limit=100`).catch(() => []));
        llms.push(...batch);
        if (batch.length < 100) break;
    }
    const languages = await dialnexa(key, "/languages").then(asList).catch(() => []);
    return { voices, llms, languages };
}

export function dialnexaCatalog(key: string, o: { languageId?: string } = {}): Promise<DialnexaCatalog> {
    const languageId = /^lang_[\w-]+$/.test(o.languageId ?? "") ? (o.languageId as string) : "";
    const id = `${key.slice(-8)}:${languageId}`;
    const hit = catalogCache.get(id);
    if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit.value;
    const value = loadCatalog(key, languageId);
    catalogCache.set(id, { at: Date.now(), value });
    value.catch(() => catalogCache.delete(id)); // a failed load is tried again next time
    if (catalogCache.size > 200) catalogCache.delete(catalogCache.keys().next().value as string);
    return value;
}

/* ───────── Agents ───────── */

/** The fields of a ScalePods agent, written the way Dialnexa stores them. */
export function dialnexaAgentBody(agent: AgentRow, c: AgentConfig, leg: "outbound" | "inbound", knowledge: string) {
    // the same prompt, greeting and voicemail text a Vapi assistant would get
    const v: any = buildVapiAssistant(agent.name, c, {
        workspaceId: agent.workspace_id,
        agentId: agent.id,
        ringTimeoutSeconds: agent.ring_timeout_seconds,
        kbReady: false,
        knowledge,
        leg,
    });
    const prompt = String(v.model.messages[0].content).replace(/\bendCall tool\b/g, "end_call function").replace(/\btransferCall tool\b/g, "call_transfer function");
    const transferTo = c.tools.transfer ? c.tools.transferNumber.replace(/[^\d+]/g, "") : "";
    const d = c.dialnexa ?? {};
    const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(n) || lo)));
    // the language the agent speaks goes into the prompt as well, so the model and the voice agree
    const spoken = d.languageName ? `${prompt}\n\n# Language\nSpeak ${d.languageName} on this call, and keep to it unless the person switches.` : prompt;
    // words the speech recognition should favour: letters, numbers and spaces, at most 100 distinct terms (50 characters each, 2,000 in all)
    const keywords: string[] = [];
    let keywordChars = 0;
    for (const t of String(d.boostedKeywords ?? "").split(/[,\n]/)) {
        const w = t.replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim().slice(0, 50);
        if (!w || keywords.includes(w) || keywords.length >= 100 || keywordChars + w.length > 2000) continue;
        keywords.push(w);
        keywordChars += w.length;
    }
    // Dialnexa keeps a default for every {{variable}} in the text and refuses an empty one: give each a plain fallback
    // (a call's own lead details replace it)
    const vars = new Set<string>();
    for (const t of [spoken, String(v.firstMessage ?? ""), c.voicemailMessage ?? ""]) for (const m of t.matchAll(/\{\{\s*([A-Za-z_][\w]*)\s*\}\}/g)) vars.add(m[1]);
    const defaults = Object.fromEntries([...vars].map((k) => [k, k === "first_name" || k === "name" ? "there" : "not provided"]));
    return {
        ...(vars.size ? { default_dynamic_variables: defaults } : {}),
        ...(keywords.length ? { boosted_keywords: keywords } : {}),
        title: String(v.name).slice(0, 70),
        prompt_text: spoken,
        welcome_message: v.firstMessage,
        ...(d.voiceId ? { voice_id: d.voiceId } : {}),
        ...(d.llmId ? { llm_id: d.llmId } : {}),
        ...(d.languageId ? { language_id: d.languageId } : {}),
        llm_temperature: c.temperature,
        // Dialnexa accepts 60 s – 90 min of talk, and 15 – 30 s of silence before it hangs up
        max_call_duration_sec: clamp(v.maxDurationSeconds, 60, 5400),
        end_call_on_silence_sec: clamp(v.silenceTimeoutSeconds, 15, 30),
        ring_duration_sec: clamp(agent.ring_timeout_seconds, 10, 60),
        voicemail_detection: leg === "outbound" && c.voicemail,
        // "hang up on voicemail" is only accepted together with detection on, so it is sent only then (see hangUpOnVoicemail)
        ...(hangUpOnVoicemail(c, leg) ? { hangup_on_voicemail: true } : {}),
        ...(leg === "outbound" && c.voicemail && c.voicemailMessage.trim() ? { voicemail_message: fillAgentVariables(c.voicemailMessage, c) } : {}),
        background_sound: c.backgroundSound === "office" ? "office" : null,
        agent_functions: [
            ...(c.tools.endCall ? [{ type: "end_call", display_name: "end_call", description: "Use when the conversation is complete or the person asks to end it, after saying goodbye." }] : []),
            ...(transferTo.length >= 8
                ? [{ type: "call_transfer", display_name: "call_transfer", description: "Use when the person asks for a human twice, or is upset.", config: { transfer_phone_number: transferTo, transfer_message: c.tools.transferMessage.slice(0, 200) } }]
                : []),
        ],
        // a fallback when the webhook with the transcript does not arrive
        post_call_analysis: [{ field_name: "call_summary", field_type: "TEXT", field_description: "What the person said, what they want and how the call ended." }],
    };
}

/** Post-call data (transcript, sentiment, analysis) is on unless the agent's owner switched it off in the agent setup. */
export async function postCallDataOn(workspaceId: string, agentId: string | null | undefined): Promise<boolean> {
    if (!agentId) return true;
    const rows = await db
        .get<{ config: { dialnexa?: { postCallData?: boolean } } | null }[]>(`voice_agents?workspace_id=${eq(workspaceId)}&or=(vapi_assistant_id.eq.${eq(agentId)},config->>inboundAssistantId.eq.${eq(agentId)})&select=config&limit=1`)
        .catch(() => []);
    return rows[0]?.config?.dialnexa?.postCallData !== false;
}

/** Whether the agent should hang up when it reaches voicemail: detection on, and no message to leave. */
export const hangUpOnVoicemail = (c: AgentConfig, leg: "outbound" | "inbound") => leg === "outbound" && !!c.voicemail && !c.voicemailMessage.trim();

const publish = (key: string, id: string, version: number) => dialnexa(key, `/agents/${id}`, { method: "PATCH", body: { version_number: version, is_published: true } });

/**
 * Updates the agent's draft and publishes it; creates a new agent when there is none (or no draft
 * is left to edit). Returns the agent id, which may differ from `existing`.
 */
export async function upsertDialnexaAgent(key: string, existing: string | null, body: Record<string, unknown>, hangUp = false): Promise<string> {
    if (existing && isDialnexaAgent(existing)) {
        const found = await dialnexaRequest(key, `/agents/${existing}`);
        if (found.status === 200) {
            const a = unwrap(found.body) ?? {};
            const drafts: number[] = (a.versions ?? []).filter((v: any) => v && v.is_published === false).map((v: any) => Number(v.version_number));
            if (a.current_version?.is_published === false) drafts.push(Number(a.current_version.version_number));
            const draft = drafts.filter(Number.isFinite).sort((x, y) => y - x)[0];
            if (draft !== undefined) {
                // when the agent should no longer hang up, clear an old flag first (it needs detection in the same request)
                if (!hangUp) await dialnexa(key, `/agents/${existing}`, { method: "PATCH", body: { voicemail_detection: true, hangup_on_voicemail: false, version_number: draft } }).catch(() => undefined);
                await dialnexa(key, `/agents/${existing}`, { method: "PATCH", body: { ...body, version_number: draft } });
                await publish(key, existing, draft);
                return existing;
            }
        } else if (found.status !== 404) throw new HttpError(502, `Dialnexa: ${dialnexaMessage(found)}`);
    }
    const created = await dialnexa<{ id: string }>(key, "/agents", { method: "POST", body: { ...body, agent_type: "Single_Prompt_Agent", pipeline_type: "Cascaded" } });
    if (!created?.id) throw new HttpError(502, "Dialnexa did not return the new agent. Check your Dialnexa dashboard before deploying again.");
    await publish(key, created.id, 0);
    return created.id;
}

export const deleteDialnexaAgent = (key: string, id: string) => dialnexa(key, `/agents/${encodeURIComponent(id)}`, { method: "DELETE" });

/** An agent that had to be re-created has a new id: point campaigns and defaults at it, then remove the old one. */
export async function replaceAgentId(key: string, workspaceId: string, from: string, to: string) {
    const ws = `workspace_id=${eq(workspaceId)}`;
    await Promise.all([
        db.update(`campaigns?${ws}&voice_assistant_id=${eq(from)}`, { voice_assistant_id: to }).catch(() => undefined),
        db.update(`campaigns?${ws}&voice_inbound_assistant_id=${eq(from)}`, { voice_inbound_assistant_id: to }).catch(() => undefined),
        db.update(`campaign_call_steps?${ws}&assistant_id=${eq(from)}`, { assistant_id: to }).catch(() => undefined),
        db.update(`workspace_voice_settings?${ws}&default_assistant_id=${eq(from)}`, { default_assistant_id: to }).catch(() => undefined),
    ]);
    await deleteDialnexaAgent(key, from).catch(() => undefined);
}

/* ───────── Calls ───────── */

export type PlaceResult = { ok: true; callId: string } | { ok: false; status: number; reason: string };

export async function placeDialnexaCall(key: string, o: { agentId: string; phoneNumberId: string | null; to: string; variables: Record<string, unknown>; notes?: Record<string, string> }): Promise<PlaceResult> {
    const metadata = Object.fromEntries(Object.entries(o.variables).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)]));
    const send = () => dialnexaRequest(key, "/calls", {
        method: "POST",
        body: { phone_number: o.to, agent_id: o.agentId, ...(o.phoneNumberId ? { phone_number_id: o.phoneNumberId } : {}), metadata, ...(o.notes ? { notes: o.notes } : {}) },
    });
    let r = await send();
    // Dialnexa checks the number is one of the agent's outbound numbers before it dials, so nothing rang yet.
    // A campaign can name an agent and a number that were never linked: link them, then place the call once more.
    if (r.status === 400 && o.phoneNumberId && /not an outbound number/i.test(dialnexaMessage(r))) {
        // the agent itself may be gone from Dialnexa (deleted there, or the app still holds an old id): linking can't help then
        const agent = await dialnexaRequest(key, `/agents/${encodeURIComponent(o.agentId)}`).catch(() => null);
        if (agent && agent.status === 404) return { ok: false, status: r.status, reason: `The agent ${o.agentId} no longer exists in your Dialnexa account (it was deleted there, or this campaign points at an old agent). In Agent studio open the agent and press Deploy again, then check the campaign uses it.` };
        try {
            // without "move": a number another agent uses is never taken away from it by a failed call
            await attachNumber(key, o.agentId, o.phoneNumberId, "outbound", false);
            r = await send();
        } catch (e) {
            // say why linking failed too, so the error (and its e-mail) points at the fix
            const why = (e as Error).message;
            return { ok: false, status: r.status, reason: `${dialnexaMessage(r)} Linking them automatically failed: ${why}. In Agent studio open this agent, choose the number in step 5 and deploy again, or pick a number that is not used by another agent.` };
        }
    }
    const call = unwrap(r.body);
    if (r.status >= 200 && r.status < 300 && call?.id) return { ok: true, callId: call.id };
    return { ok: false, status: r.status, reason: dialnexaMessage(r) };
}

export async function getDialnexaCall(key: string, callId: string): Promise<any | null> {
    const r = await dialnexaRequest(key, `/calls/${encodeURIComponent(callId)}`, { timeoutMs: 15_000 });
    const call = unwrap(r.body);
    return r.status === 200 && call?.id ? call : null;
}

const OPEN = ["", "created", "initiated", "sent", "received", "queued", "scheduled", "in_progress", "in-progress", "ringing"];
export const dialnexaEnded = (call: any) => !OPEN.includes(String(call?.status ?? "").toLowerCase());

/** Dialnexa bills in rupees; the app reports costs in dollars at this rate (DIALNEXA_INR_PER_USD to change it). */
export const inrPerUsd = () => Number(process.env.DIALNEXA_INR_PER_USD) || 85;

/** "[{role, content}]" or plain text → the "AI: … / User: …" lines the analysis reads. */
export function dialnexaTranscript(raw: unknown): { text: string; messages: { role: string; message: string }[] | null } {
    if (typeof raw !== "string" || !raw.trim()) return { text: "", messages: null };
    try {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
            const messages = list.filter((m) => m?.content && m.role !== "system").map((m) => ({ role: m.role === "user" ? "user" : "bot", message: String(m.content) }));
            return { text: messages.map((m) => `${m.role === "user" ? "User" : "AI"}: ${m.message}`).join("\n"), messages };
        }
    } catch {
        /* plain text */
    }
    return { text: raw.trim(), messages: null };
}

/** A Dialnexa call record → the voice_complete_call payload. */
export function dialnexaStore(call: any, o: { workspaceId: string; attemptId?: string | null; customerName?: string | null; transcript?: string; summary?: string }) {
    const status = String(call.status ?? "").toLowerCase();
    const reason = String(call.end_reason ?? "") || status;
    const inbound = call.call_direction === "inbound";
    const duration = Number(call.duration);
    const voicemail = /voicemail|call_screener/i.test(reason);
    const outcome = voicemail ? "voicemail" : status === "completed" ? "completed" : status === "busy" || /busy/i.test(reason) ? "busy" : status === "failed" ? "failed" : "no_answer";
    const inr = Number(call.billing?.total_amount_inr);
    const startedAt = call.called_time || call.initiated_time || null;
    const started = startedAt && !Number.isNaN(Date.parse(startedAt)) ? new Date(startedAt) : null;
    const t = dialnexaTranscript(o.transcript ?? (typeof call.transcript === "string" ? call.transcript : undefined));
    return {
        call_id: call.id,
        workspace_id: o.workspaceId,
        attempt_id: o.attemptId ?? null,
        vapi_status: "ended",
        ended_reason: reason,
        outcome_status: outcome,
        started_at: started?.toISOString() ?? null,
        ended_at: started && duration > 0 ? new Date(started.getTime() + duration * 1000).toISOString() : new Date().toISOString(),
        duration_seconds: Number.isFinite(duration) ? duration : null,
        cost_usd: Number.isFinite(inr) ? Math.round((inr / inrPerUsd()) * 10000) / 10000 : null,
        cost_breakdown: call.billing ? { currency: "INR", total: inr, lines: call.billing.line_items ?? [] } : null,
        assistant_id: call.agent_id ?? null,
        phone_number_id: call.phone_number_id ?? null,
        direction: inbound ? "inboundPhoneCall" : "outboundPhoneCall",
        customer_phone: (inbound ? call.from_number : call.to_number) || null,
        customer_name: o.customerName ?? null,
        transcript: t.text || null,
        messages: t.messages,
        summary: o.summary || call.postcallanalysis?.call_summary || null,
        // nobody answered: nothing for the AI to read
        ...(outcome === "completed" ? {} : { sentiment: outcome === "voicemail" ? "voicemail" : "no_answer", analysis_status: "skipped" }),
    };
}

/* ───────── Connect ───────── */

/** Registers the webhook that brings each finished call (with its transcript) back to this app. */
async function registerWebhook(apiKey: string, workspaceId: string) {
    const base = publicAppUrl();
    if (!base) return { webhookId: "", webhookSecret: "" };
    const webhookSecret = randomBytes(32).toString("hex");
    const r = await dialnexaRequest(apiKey, "/user-webhooks", { method: "POST", body: { url: `${base}/api/voice/engine/dialnexa-events?ws=${workspaceId}`, events: ["call.completed"], is_active: true, secret: webhookSecret } });
    const data = unwrap(r.body);
    const webhookId = data?.webhook?.id || data?.id || "";
    if (!webhookId) console.error("[dialnexa] webhook not registered:", r.status, dialnexaMessage(r));
    return { webhookId, webhookSecret: webhookId ? webhookSecret : "", reason: webhookId ? "" : `Dialnexa answered: ${dialnexaMessage(r)}` };
}

const saveCredential = (workspaceId: string, secret: Record<string, string>, meta: Record<string, unknown>) =>
    db.rpc("voice_set_credential", { p_workspace_id: workspaceId, p_provider: "dialnexa", p_secret: secret, p_meta: meta });

/**
 * Checks the key, saves it (encrypted, in Supabase Vault) and registers the call webhook. Without a
 * public https address the engine still follows calls by polling, but without transcripts.
 */
export async function connectDialnexa(workspaceId: string, apiKey: string) {
    await dialnexa(apiKey, "/auth/validate");
    const [numbers, wallet] = await Promise.all([listDialnexaNumbers(apiKey).catch(() => []), dialnexa<any>(apiKey, "/billing/wallet").catch(() => null)]);
    const previous = await storedCredential(workspaceId, "dialnexa");
    const same = previous?.apiKey === apiKey && !!previous?.webhookId;
    const hook: { webhookId: string; webhookSecret: string } = same ? { webhookId: previous!.webhookId, webhookSecret: previous!.webhookSecret || "" } : await registerWebhook(apiKey, workspaceId);
    await saveCredential(workspaceId, { apiKey, ...hook }, { phoneNumbers: numbers.length, last4: apiKey.slice(-4), webhook: !!hook.webhookId, balanceInr: wallet?.balance_inr ?? null, connectedAt: new Date().toISOString() });
    // read it back: the guide must never say "connected" for a key that did not reach the vault
    if (!(await storedCredential(workspaceId, "dialnexa"))?.apiKey) throw new HttpError(500, "The key was verified but could not be saved. Try again, and ask ScalePods for help if it keeps failing.");
    return { phoneNumbers: numbers.length, webhook: !!hook.webhookId, balanceInr: (wallet?.balance_inr ?? null) as number | null };
}

/**
 * Sets up the call webhook for a workspace that connected before it had a public address
 * (APP_PUBLIC_URL), or whose webhook was removed in Dialnexa. Nothing happens when one is registered.
 */
export async function ensureDialnexaWebhook(workspaceId: string, why?: { reason?: string }): Promise<boolean> {
    const c = await storedCredential(workspaceId, "dialnexa");
    if (!c?.apiKey) return false;
    if (!publicAppUrl()) {
        if (why) why.reason = "this app has no public https address (APP_PUBLIC_URL), so Dialnexa cannot reach it";
        return false;
    }
    if (c.webhookId && c.webhookSecret) {
        const alive = await dialnexaRequest(c.apiKey, `/user-webhooks/${encodeURIComponent(c.webhookId)}`);
        if (alive.status === 200 && unwrap(alive.body)?.webhook?.is_active === false || unwrap(alive.body)?.is_active === false) {
            // registered but switched off in Dialnexa: switch it on again
            await dialnexaRequest(c.apiKey, `/user-webhooks/${encodeURIComponent(c.webhookId)}`, { method: "PATCH", body: { is_active: true } });
        }
        if (alive.status !== 404) return true;
    }
    const hook = await registerWebhook(c.apiKey, workspaceId);
    if (!hook.webhookId) {
        if (why) why.reason = hook.reason;
        return false;
    }
    await saveCredential(workspaceId, { apiKey: c.apiKey, webhookId: hook.webhookId, webhookSecret: hook.webhookSecret }, { last4: c.apiKey.slice(-4), webhook: true, connectedAt: new Date().toISOString() });
    return true;
}

export async function disconnectDialnexa(workspaceId: string) {
    const c = await storedCredential(workspaceId, "dialnexa");
    if (c?.apiKey && c.webhookId) await dialnexaRequest(c.apiKey, `/user-webhooks/${c.webhookId}`, { method: "DELETE" });
    await db.rpc("voice_delete_credential", { p_workspace_id: workspaceId, p_provider: "dialnexa" });
}
