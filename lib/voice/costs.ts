/**
 * What calling actually cost one workspace, call by call:
 *  - voice AI: what Vapi charged for the call (voice_calls.cost_usd and its breakdown)
 *  - phone line: what Twilio charged for the matching call, read from the workspace's own Twilio account
 *  - call analysis: the workspace's own AI key (ai_usage_log), estimated for calls made before logging began
 * Vapi and Twilio bill the workspace directly; nothing here is a ScalePods charge.
 */
import { db, eq } from "@/lib/supabase/admin";
import { rangeFilter, type ServerRange } from "@/lib/date-range";
import { storedCredential, twilio } from "@/lib/voice/vapi/server";
import { analysisCostPerCall } from "./setup/cost-estimates";
import { getStack } from "./profile";
import { dialnexaKey, dialnexaWallet, getDialnexaCall, inrPerUsd } from "./dialnexa/server";
import { isDialnexaCall, type VoiceStack } from "./stack";

export type CostLine = { calls: number; minutes: number; vapi: number; twilio: number; ai: number; total: number; perCall: number; perMinute: number };
export type CallCost = { callId: string; agent: string; phone: string | null; at: string; seconds: number; test: boolean; vapi: number; twilio: number | null; ai: number; total: number; inr?: number | null };
import { AED_PER_USD, type MaqsamRate } from "./costs-shared";
import { getRateCard, lookupRate, rateUsd } from "./maqsam/rates";
import { MAQSAM_CONNECT_USD } from "./maqsam/rates-shared";
export { AED_PER_USD, type MaqsamRate };
export type VoiceCosts = {
    totals: CostLine & { parts: { speechToText: number; model: number; voice: number; platform: number; telephony: number }; numberRent: number | null };
    agents: (CostLine & { id: string; name: string })[];
    recent: CallCost[];
    twilio: { connected: boolean; matched: number; phoneCalls: number; error: string | null };
    aiEstimated: boolean;
    stack: VoiceStack;
    /** Dialnexa: pulled live from the customer's Dialnexa account */
    dialnexa?: { balanceInr: number | null; spentInr: number; pulled: number; error: string | null };
    maqsam?: MaqsamRate & { estimatedMinutes: number; estimatedUsd: number; matchedCalls: number; card: { currency: string; source: string; updatedAt: string } };
};

type Call = {
    call_id: string;
    assistant_id: string | null;
    assistant_name: string | null;
    source: string | null;
    direction: string | null;
    customer_phone: string | null;
    started_at: string | null;
    created_at: string;
    duration_seconds: number | null;
    cost_usd: number | null;
    cost_breakdown: Record<string, unknown> | null;
    analysis_status: string | null;
};
type TwilioCall = { to: string; from: string; start_time: string | null; price: string | null; used?: boolean };

const PAGE = 1000;
const MAX_CALLS = 20_000;

/** PostgREST returns at most 1,000 rows at once. */
async function all<T>(query: string, max = MAX_CALLS): Promise<T[]> {
    const out: T[] = [];
    for (let offset = 0; offset < max; offset += PAGE) {
        const rows = await db.get<T[]>(`${query}&limit=${PAGE}&offset=${offset}`);
        out.push(...rows);
        if (rows.length < PAGE) break;
    }
    return out;
}

const day = (iso: string) => iso.slice(0, 10);
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** Twilio's own record of each call in the range (up to 5,000), with what it charged. */
async function twilioCalls(sid: string, token: string, from: string, to: string | null): Promise<TwilioCall[]> {
    const out: TwilioCall[] = [];
    let path = "/Calls.json";
    let query: Record<string, string> | undefined = { PageSize: "1000", "StartTime>": day(from), ...(to ? { "StartTime<": day(new Date(Date.parse(to) + 86_400_000).toISOString()) } : {}) };
    for (let page = 0; page < 5 && path; page++) {
        const r: { calls?: TwilioCall[]; next_page_uri?: string | null } = await twilio(sid, token, path, { query });
        out.push(...(r.calls ?? []));
        // next_page_uri is the full path; twilio() wants the part after the account
        const next = r.next_page_uri?.split(/\/Accounts\/AC[0-9a-fA-F]{32}/)[1];
        if (!next) break;
        const [p, q] = next.split("?");
        path = p;
        query = Object.fromEntries(new URLSearchParams(q));
    }
    return out;
}

function line(calls: CallCost[]): CostLine {
    const sum = (f: (c: CallCost) => number) => calls.reduce((n, c) => n + f(c), 0);
    const minutes = sum((c) => c.seconds) / 60;
    const total = sum((c) => c.total);
    return {
        calls: calls.length,
        minutes: Math.round(minutes * 10) / 10,
        vapi: round(sum((c) => c.vapi)),
        twilio: round(sum((c) => c.twilio ?? 0)),
        ai: round(sum((c) => c.ai)),
        total: round(total),
        perCall: calls.length ? round(total / calls.length) : 0,
        perMinute: minutes ? round(total / minutes) : 0,
    };
}

/**
 * Dialnexa: what each call cost comes from Dialnexa itself. Calls with no cost yet, and calls from the
 * last day (their bill can land after the call ends), are read again from the account and saved.
 */
async function pullDialnexa(workspaceId: string, rows: Call[]) {
    const out = { balanceInr: null as number | null, spentInr: 0, pulled: 0, error: null as string | null };
    const key = await dialnexaKey(workspaceId);
    if (!key) {
        out.error = "Dialnexa is not connected.";
        return out;
    }
    const recent = Date.now() - 24 * 3600_000;
    const stale = rows.filter((c) => isDialnexaCall(c.call_id) && (c.cost_usd === null || Date.parse(c.created_at) > recent)).slice(0, 60);
    const rate = inrPerUsd();
    for (let i = 0; i < stale.length; i += 6) {
        await Promise.all(
            stale.slice(i, i + 6).map(async (c) => {
                const call = await getDialnexaCall(key, c.call_id).catch(() => null);
                const inr = Number(call?.billing?.total_amount_inr);
                if (!call || !Number.isFinite(inr)) return;
                const usd = Math.round((inr / rate) * 10000) / 10000;
                const duration = Number(call.duration);
                const breakdown = { currency: "INR", total: inr, lines: call.billing.line_items ?? [] };
                c.cost_usd = usd;
                c.cost_breakdown = breakdown;
                if (Number.isFinite(duration) && duration > 0) c.duration_seconds = duration;
                out.pulled++;
                await db.update(`voice_calls?call_id=${eq(c.call_id)}&workspace_id=${eq(workspaceId)}`, { cost_usd: usd, cost_breakdown: breakdown, ...(Number.isFinite(duration) && duration > 0 ? { duration_seconds: duration } : {}) }).catch(() => undefined);
            }),
        );
    }
    const wallet = await dialnexaWallet(key).catch((e) => ((out.error = (e as Error).message), null));
    out.balanceInr = wallet?.balanceInr ?? null;
    return out;
}

export async function voiceCosts(workspaceId: string, range: ServerRange, opts: { agentId?: string } = {}): Promise<VoiceCosts> {
    const ws = `workspace_id=${eq(workspaceId)}`;
    const agents = await db.get<{ id: string; name: string; vapi_assistant_id: string | null }[]>(`voice_agents?${ws}&select=id,name,vapi_assistant_id`);
    const only = opts.agentId ? agents.find((a) => a.id === opts.agentId) : null;
    const filter = opts.agentId ? `&assistant_id=${eq(only?.vapi_assistant_id || "none")}` : "";
    const rows = await all<Call>(
        `voice_calls?${ws}${rangeFilter("created_at", range)}${filter}&select=call_id,assistant_id,assistant_name,source,direction,customer_phone,started_at,created_at,duration_seconds,cost_usd,cost_breakdown,analysis_status&order=created_at.desc`,
    );

    const stack = await getStack(workspaceId);
    const dnx = stack === "dialnexa" ? await pullDialnexa(workspaceId, rows).catch((e) => ({ balanceInr: null, spentInr: 0, pulled: 0, error: (e as Error).message })) : undefined;
    const maqsamRate = stack === "maqsam_vapi" ? (((await db.get<{ value: MaqsamRate }[]>(`workspace_settings?${ws}&key=eq.voice.maqsam_rate&select=value`).catch(() => []))[0]?.value ?? null) as MaqsamRate | null) : null;
    const maqsamPerMin = maqsamRate?.perMinuteAed && maqsamRate.perMinuteAed > 0 ? maqsamRate.perMinuteAed / AED_PER_USD : null;
    const maqsamCard = stack === "maqsam_vapi" ? await getRateCard().catch(() => null) : null;
    let maqsamMinutes = 0;
    let maqsamUsd = 0;
    let maqsamMatched = 0;

    // call analysis on the workspace's own AI key: what was logged, else the average of those, else the list estimate
    const logged = await all<{ call_id: string; cost_usd: number | null; model: string }>(
        `ai_usage_log?${ws}&key_owner=eq.workspace&call_id=not.is.null${rangeFilter("created_at", { from: range.from, to: null })}&select=call_id,cost_usd,model&order=created_at.desc`,
    ).catch(() => []);
    const aiBy = new Map<string, number>();
    for (const l of logged) aiBy.set(l.call_id, (aiBy.get(l.call_id) ?? 0) + num(l.cost_usd));
    const average = aiBy.size ? [...aiBy.values()].reduce((a, b) => a + b, 0) / aiBy.size : (analysisCostPerCall("claude-sonnet-5-5") ?? 0);
    let aiEstimated = false;

    // phone line: the workspace's own Twilio account
    const phone = { connected: false, matched: 0, phoneCalls: 0, error: null as string | null };
    let tw: TwilioCall[] = [];
    let numberRent: number | null = null;
    // only a Twilio setup is priced from Twilio: a Dialnexa or Maqsam workspace never shows Twilio costs, even if a Twilio key is still saved
    const creds = stack === "twilio_vapi" ? await storedCredential(workspaceId, "twilio") : null;
    const since = range.from ?? (rows.length ? rows[rows.length - 1].created_at : new Date().toISOString());
    if (creds?.accountSid && creds.authToken) {
        phone.connected = true;
        try {
            const [calls, rent] = await Promise.all([
                rows.length ? twilioCalls(creds.accountSid, creds.authToken, since, range.to) : Promise.resolve([]),
                opts.agentId
                    ? Promise.resolve(null)
                    : twilio<{ usage_records?: { price: string | number }[] }>(creds.accountSid, creds.authToken, "/Usage/Records.json", {
                          query: { Category: "phonenumbers", StartDate: day(since), EndDate: day(range.to ?? new Date().toISOString()) },
                      }),
            ]);
            tw = calls;
            if (rent) numberRent = round((rent.usage_records ?? []).reduce((n, r) => n + Math.abs(num(r.price)), 0));
        } catch (e) {
            phone.error = (e as Error).message.slice(0, 200);
        }
    }
    const byNumber = new Map<string, TwilioCall[]>();
    for (const c of tw) for (const n of new Set([c.to, c.from])) byNumber.set(n, [...(byNumber.get(n) ?? []), c]);
    const match = (c: Call): number | null => {
        if (!c.customer_phone || c.direction === "webCall") return null;
        const at = Date.parse(c.started_at ?? c.created_at);
        let best: TwilioCall | null = null;
        let gap = 5 * 60_000;
        for (const t of byNumber.get(c.customer_phone) ?? []) {
            const d = Math.abs(Date.parse(t.start_time ?? "") - at);
            if (!t.used && d < gap) [best, gap] = [t, d];
        }
        if (!best || best.price === null) return null;
        best.used = true;
        return Math.abs(num(best.price));
    };

    const agentOf = new Map(agents.filter((a) => a.vapi_assistant_id).map((a) => [a.vapi_assistant_id!, a]));
    const parts = { speechToText: 0, model: 0, voice: 0, platform: 0, telephony: 0 };
    const priced = rows.map((c) => {
        const b = c.cost_breakdown ?? {};
        parts.speechToText += num(b.stt);
        parts.model += num(b.llm);
        parts.voice += num(b.tts);
        parts.platform += num(b.vapi);
        parts.telephony += num(b.transport);
        let tel = stack === "twilio_vapi" ? match(c) : null;
        if (stack === "maqsam_vapi" && c.customer_phone && c.direction !== "webCall" && num(c.duration_seconds) > 0) {
            // the rate of the destination in Maqsam's rate card; the customer's own per-minute rate covers numbers it does not list
            const hit = maqsamCard ? lookupRate(maqsamCard, c.customer_phone, c.direction === "inboundPhoneCall" ? "Inbound" : "Outbound") : null;
            const base = hit && maqsamCard ? rateUsd(maqsamCard, hit) : maqsamPerMin;
            // Maqsam also charges $0.02 a minute for connecting the number to the voice agent
            const perMin = base !== null && base !== undefined ? base + MAQSAM_CONNECT_USD : base;
            if (perMin !== null && perMin !== undefined) {
                tel = (num(c.duration_seconds) / 60) * perMin;
                maqsamMinutes += num(c.duration_seconds) / 60;
                maqsamUsd += tel;
                if (hit) maqsamMatched++;
            }
        }
        if (c.customer_phone && c.direction !== "webCall") phone.phoneCalls++;
        if (tel !== null) phone.matched++;
        let ai = aiBy.get(c.call_id);
        if (ai === undefined && c.analysis_status === "done") {
            ai = average;
            aiEstimated = true;
        }
        const agent = c.assistant_id ? agentOf.get(c.assistant_id) : undefined;
        const vapi = num(c.cost_usd);
        return {
            callId: c.call_id,
            agentId: agent?.id ?? c.assistant_id ?? "other",
            agent: agent?.name ?? c.assistant_name ?? "Other",
            phone: c.customer_phone,
            at: c.started_at ?? c.created_at,
            seconds: num(c.duration_seconds),
            test: c.source === "test",
            vapi: round(vapi),
            twilio: tel === null ? null : round(tel),
            ai: round(ai ?? 0),
            total: round(vapi + (tel ?? 0) + (ai ?? 0)),
            inr: dnx ? (c.cost_breakdown && (c.cost_breakdown as any).currency === "INR" ? num((c.cost_breakdown as any).total) : c.cost_usd === null ? null : Math.round(num(c.cost_usd) * inrPerUsd() * 100) / 100) : undefined,
        };
    });

    const groups = new Map<string, typeof priced>();
    for (const c of priced) groups.set(c.agentId, [...(groups.get(c.agentId) ?? []), c]);
    for (const k of Object.keys(parts) as (keyof typeof parts)[]) parts[k] = round(parts[k]);

    return {
        totals: { ...line(priced), parts, numberRent },
        agents: [...groups.entries()].map(([id, calls]) => ({ id, name: calls[0].agent, ...line(calls) })).sort((a, b) => b.total - a.total),
        recent: priced.slice(0, 50).map(({ agentId: _agentId, ...c }) => c),
        twilio: phone,
        aiEstimated,
        stack,
        ...(dnx ? { dialnexa: { ...dnx, spentInr: Math.round(priced.reduce((n, c) => n + (c.inr ?? 0), 0) * 100) / 100 } } : {}),
        ...(stack === "maqsam_vapi" ? { maqsam: { perMinuteAed: maqsamRate?.perMinuteAed ?? null, monthlyRentAed: maqsamRate?.monthlyRentAed ?? null, estimatedMinutes: Math.round(maqsamMinutes * 10) / 10, estimatedUsd: round(maqsamUsd), matchedCalls: maqsamMatched, card: { currency: maqsamCard?.currency ?? "USD", source: maqsamCard?.source ?? "", updatedAt: maqsamCard?.updatedAt ?? "" } } } : {}),
    };
}
