import { db, eq } from "@/lib/supabase/admin";
import type { NormalizedCall, Runtime } from "./call-events";
import { sendCallAlerts } from "./call-alerts";
import { logRun } from "./shared";

/**
 * AI call analysis (was the second half of the n8n "Voice Call Sentiment" workflow).
 * Workspace settings (prompt, labels, alerts) come from Supabase; the workspace's own AI key
 * (Anthropic or OpenAI) is used when saved, otherwise ScalePods' Claude (ANTHROPIC_API_KEY).
 * Calls already analysed are skipped, so the webhook and the monitor can both fire safely.
 */

export type AnalysisConfig = {
    workspace_id: string;
    company: string;
    agent_name: string;
    sentiments: string[];
    statuses: string[];
    positive: string[];
    short_call_seconds: number;
    alert_webhook_url: string;
    crm_webhook_url: string;
};

type Source = Pick<NormalizedCall, "call_id" | "agent_name" | "customer_name" | "customer_phone" | "ended_reason" | "duration_seconds" | "transcript"> & { store?: Record<string, any> };

export type AnalysisRequest = {
    call_id: string;
    workspace_id: string;
    ended_reason: string | null;
    duration_seconds: number | null;
    customer_name: string | null;
    customer_phone: string | null;
    recording_url: string | null;
    has_transcript: boolean;
    config: AnalysisConfig;
    system_prompt: string;
    user_message: string;
};

export type AnalysisResult = {
    call_id: string;
    workspace_id: string;
    sentiment: string;
    lead_status: string;
    call_outcome: string | null;
    is_positive: boolean;
    is_voicemail: boolean;
    is_gatekeeper: boolean;
    is_ai_screener: boolean;
    note: string | null;
    appointment_time: string | null;
    next_action: string | null;
    interest_score: number | null;
    analysis_status: "done" | "failed" | "skipped";
    analysis_error: string | null;
    analyzed_at: string;
};

export type AiInfo = { provider: string; model: string; input_tokens?: number; output_tokens?: number };

const DEFAULT_PROMPT = `You are a call analyst for {{company}}. You review transcripts of outbound sales calls made by an AI voice agent ({{agent_name}}) and classify them so each lead is routed correctly in the CRM.

Read the whole transcript first. Only lines spoken by a live human prospect count as engagement - recorded greetings, phone menus and call-screening assistants are not the prospect.

STEP 1 - WHO PICKED UP (always check first)
- Voicemail / answering machine ("leave a message", "after the tone", "is not available") -> sentiment "voicemail", is_voicemail true.
- AI call screener or automated assistant (e.g. "state your name and why you are calling", Google call screen, carrier AI assistant) and the prospect never joins -> sentiment "ai_screener", is_ai_screener true.
- A human gatekeeper (receptionist, assistant, colleague, family member) answers and the prospect never speaks -> sentiment "gatekeeper", is_gatekeeper true.
- Nobody speaks or the line drops immediately -> sentiment "no_answer".

STEP 2 - DO NOT CALL
If the prospect asks not to be called again, to be removed from the list, or says the number is wrong and asks to stop -> sentiment "dnd".

STEP 3 - SENTIMENT OF A REAL CONVERSATION (prospect's words only, ignore the agent)
- positive: shows interest, asks about the offer, shares needs, agrees to a meeting or to receive information.
- neutral: polite but non-committal, bad timing, asks to be called later.
- negative: clear rejection, annoyed, not interested.
Weight the prospect's last meaningful statement most, but consider the whole call.

STEP 4 - LEAD STATUS
Pick the closest allowed status. A confirmed meeting date/time means the meeting/booked status. Use the not-interested status only for an explicit rejection with no curiosity.

STEP 5 - NOTE
For a real conversation write 5-6 short lines: who answered, what they said, needs or objections, any numbers or dates, how the call ended, and the recommended next step. For voicemail, screener, gatekeeper or no answer write 1-2 lines.`;

/** Build Analysis Request: returns null when the call was already analysed. */
export function buildAnalysisRequest(src: Source, rt: Runtime, row: Record<string, any>): AnalysisRequest | null {
    if (["done", "skipped"].includes(row.analysis_status)) return null;
    const s = rt.settings || {};
    const arr = (v: unknown, d: string[]) => (Array.isArray(v) && v.length ? (v as string[]) : d);
    const cfg: AnalysisConfig = {
        workspace_id: rt.workspace_id,
        company: rt.company || "the company",
        agent_name: src.agent_name || row.assistant_name || "the AI agent",
        sentiments: arr(s.sentiment_labels, ["positive", "neutral", "negative", "dnd", "voicemail", "gatekeeper", "ai_screener", "no_answer"]),
        statuses: arr(s.lead_statuses, ["Interested", "Callback", "Meeting Booked", "Not Interested", "DND", "Voicemail", "No Answer", "Wrong Number"]),
        positive: arr(s.positive_labels, ["positive"]),
        short_call_seconds: Number(s.short_call_seconds ?? 10),
        alert_webhook_url: s.alert_webhook_url || "",
        crm_webhook_url: s.crm_webhook_url || "",
    };
    const fill = (t: string) => t.replace(/\{\{\s*company\s*\}\}/g, cfg.company).replace(/\{\{\s*agent_name\s*\}\}/g, cfg.agent_name);
    const contract = `

OUTPUT CONTRACT (always follow; overrides anything above about format):
Respond with ONLY one raw JSON object - no markdown, no code fences, no text before or after.
{
  "sentiment": "EXACTLY one of: ${cfg.sentiments.join(" | ")}",
  "lead_status": "EXACTLY one of: ${cfg.statuses.join(" | ")}",
  "call_outcome": "voicemail | ai_screener | gatekeeper | no_answer | short_disconnect | conversation | appointment_booked",
  "is_voicemail": true or false,
  "is_gatekeeper": true or false,
  "is_ai_screener": true or false,
  "note": "5-6 short lines separated by \\n for a conversation, 1-2 lines otherwise",
  "appointment_time": "confirmed date/time as said, or null",
  "next_action": "one short recommended next step",
  "interest_score": integer 0-100
}`;
    const transcript = src.transcript || row.transcript || "";
    const duration = src.duration_seconds ?? (row.duration_seconds != null ? Number(row.duration_seconds) : null);
    const userMessage = [
        `Prospect name: ${src.customer_name || row.customer_name || "unknown"}`,
        `Prospect number: ${src.customer_phone || row.customer_phone || "unknown"}`,
        `Duration (seconds): ${duration ?? "unknown"}`,
        `Ended reason: ${src.ended_reason || row.ended_reason || "unknown"}`,
        "",
        "TRANSCRIPT:",
        transcript || "(empty)",
    ].join("\n");
    return {
        call_id: src.call_id,
        workspace_id: cfg.workspace_id,
        ended_reason: src.ended_reason || row.ended_reason || null,
        duration_seconds: duration,
        customer_name: src.customer_name || row.customer_name || null,
        customer_phone: src.customer_phone || row.customer_phone || null,
        recording_url: row.recording_url || src.store?.recording_url || null,
        has_transcript: transcript.length > 20,
        config: cfg,
        system_prompt: fill(s.analysis_prompt || DEFAULT_PROMPT) + contract,
        user_message: userMessage,
    };
}

/** Classify with the workspace's own key (Anthropic or OpenAI) or ScalePods' Claude. Never throws. */
export async function classifyCall(req: AnalysisRequest, llm: Runtime["llm"]): Promise<{ output: string; error: string | null; ai: AiInfo }> {
    if (llm?.apiKey) {
        const provider = llm.provider === "openai" ? "openai" : "anthropic";
        const model = (llm.model || "").trim() || (provider === "openai" ? "gpt-4o-mini" : "claude-opus-5-5");
        try {
            if (provider === "anthropic") {
                // server-side refusal fallback is only offered on these model lines
                const fb = /^claude-(opus-5|sonnet-5-5|fable-5)/.test(model);
                const r = await fetch("https://api.anthropic.com/v1/messages", {
                    method: "POST",
                    headers: { "x-api-key": llm.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json", ...(fb ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}) },
                    body: JSON.stringify({ model, max_tokens: 4000, system: req.system_prompt, messages: [{ role: "user", content: req.user_message }], output_config: { effort: "low" }, ...(fb ? { fallbacks: "default" } : {}) }),
                    signal: AbortSignal.timeout(90_000),
                });
                const res = (await r.json().catch(() => ({}))) as any;
                if (!r.ok) throw new Error(res?.error?.message || JSON.stringify(res).slice(0, 300));
                if (res.stop_reason === "refusal") return { output: "", error: `The AI declined to analyse this call (${(res.stop_details || {}).category || "policy"})`, ai: { provider, model } };
                const text = (res.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
                return { output: text, error: null, ai: { provider, model: res.model || model, input_tokens: res.usage?.input_tokens, output_tokens: res.usage?.output_tokens } };
            }
            const r = await fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: { Authorization: `Bearer ${llm.apiKey}`, "content-type": "application/json" },
                body: JSON.stringify({ model, response_format: { type: "json_object" }, messages: [{ role: "system", content: req.system_prompt }, { role: "user", content: req.user_message }] }),
                signal: AbortSignal.timeout(90_000),
            });
            const res = (await r.json().catch(() => ({}))) as any;
            if (!r.ok) throw new Error(res?.error?.message || JSON.stringify(res).slice(0, 300));
            return { output: res.choices?.[0]?.message?.content || "", error: null, ai: { provider, model: res.model || model, input_tokens: res.usage?.prompt_tokens, output_tokens: res.usage?.completion_tokens } };
        } catch (e) {
            return { output: "", error: `${provider} key failed: ${String((e as Error).message).slice(0, 300)}`, ai: { provider, model } };
        }
    }

    // ScalePods' Claude (the n8n "Claude (ScalePods)" model node: Sonnet 5.5, 1200 tokens, temperature 0.1)
    const ai: AiInfo = { provider: "scalepods", model: "Claude (ScalePods)" };
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) return { output: "", error: "No AI key: the workspace has none saved and ANTHROPIC_API_KEY is not set on the server.", ai };
    const send = (withTemperature: boolean) =>
        fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
            body: JSON.stringify({ model: process.env.VOICE_ANALYSIS_MODEL || "claude-sonnet-5-5", max_tokens: 1200, ...(withTemperature ? { temperature: 0.1 } : {}), system: req.system_prompt, messages: [{ role: "user", content: req.user_message }] }),
            signal: AbortSignal.timeout(90_000),
        });
    try {
        let r = await send(true);
        let res = (await r.json().catch(() => ({}))) as any;
        if (r.status === 400 && /temperature/i.test(res?.error?.message || "")) {
            r = await send(false);
            res = await r.json().catch(() => ({}));
        }
        if (!r.ok) throw new Error(res?.error?.message || `HTTP ${r.status}`);
        if (res.stop_reason === "refusal") return { output: "", error: "The AI declined to analyse this call", ai };
        return { output: (res.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n"), error: null, ai: { ...ai, input_tokens: res.usage?.input_tokens, output_tokens: res.usage?.output_tokens } };
    } catch (e) {
        return { output: "", error: `ScalePods AI failed: ${String((e as Error).message).slice(0, 300)}`, ai };
    }
}

/** Models often put real line breaks inside the multi-line "note" string: escape them before parsing. */
function escapeInStrings(t: string) {
    let res = "";
    let inStr = false;
    let esc = false;
    for (const ch of t) {
        if (inStr) {
            if (esc) {
                esc = false;
                res += ch;
                continue;
            }
            if (ch === "\\") {
                esc = true;
                res += ch;
                continue;
            }
            if (ch === '"') {
                inStr = false;
                res += ch;
                continue;
            }
            if (ch === "\n") {
                res += "\\n";
                continue;
            }
            if (ch === "\r") continue;
            if (ch === "\t") {
                res += "\\t";
                continue;
            }
            res += ch;
        } else {
            if (ch === '"') inStr = true;
            res += ch;
        }
    }
    return res;
}

const low = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Parse & Validate Analysis: coerces the model output onto the workspace's labels + call-type rules. */
export function parseAnalysis(req: AnalysisRequest, raw: string, llmError: string | null): AnalysisResult {
    const cfg = req.config;
    let parsed: any = {};
    let parseError: string | null = null;
    const body = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
    try {
        parsed = JSON.parse(body) || {};
    } catch {
        try {
            parsed = JSON.parse(escapeInStrings(body)) || {};
        } catch (e2) {
            parseError = llmError || `AI output was not valid JSON: ${(e2 as Error).message}`;
        }
    }
    const pick = (v: unknown, allowed: string[], fb: string) => allowed.find((a) => low(a) === low(v)) || fb;
    const label = (name: string, fb: string) => cfg.sentiments.find((x) => low(x) === name) || fb;
    const status = (re: RegExp, fb: string) => cfg.statuses.find((x) => re.test(x)) || fb;
    const neutral = label("neutral", cfg.sentiments[0]);
    const noContact = status(/no.?answer|busy|no.?contact/i, cfg.statuses[cfg.statuses.length - 1]);

    let sentiment = pick(parsed.sentiment, cfg.sentiments, neutral);
    let leadStatus = pick(parsed.lead_status, cfg.statuses, noContact);
    const outcome = low(parsed.call_outcome);
    const isVoicemail = parsed.is_voicemail === true || low(sentiment) === "voicemail" || outcome === "voicemail";
    const isScreener = !isVoicemail && (parsed.is_ai_screener === true || low(sentiment) === "ai_screener" || outcome === "ai_screener");
    const isGatekeeper = !isVoicemail && !isScreener && (parsed.is_gatekeeper === true || low(sentiment) === "gatekeeper" || outcome === "gatekeeper");

    if (isVoicemail) {
        sentiment = label("voicemail", neutral);
        leadStatus = status(/voicemail/i, noContact);
    } else if (isScreener) {
        sentiment = label("ai_screener", label("gatekeeper", neutral));
        leadStatus = pick(parsed.lead_status, cfg.statuses, noContact);
    } else if (isGatekeeper) {
        sentiment = label("gatekeeper", neutral);
    }
    const isShort = typeof req.duration_seconds === "number" && req.duration_seconds < cfg.short_call_seconds;
    if (isShort && !isVoicemail && !isScreener && !isGatekeeper && !["conversation", "appointment_booked"].includes(outcome)) {
        sentiment = label("no_answer", neutral);
        leadStatus = noContact;
    }

    const score =
        Number.isFinite(Number(parsed.interest_score)) && parsed.interest_score !== null ? Math.max(0, Math.min(100, Math.round(Number(parsed.interest_score)))) : null;
    const appt = parsed.appointment_time && low(parsed.appointment_time) !== "null" ? String(parsed.appointment_time) : null;
    return {
        call_id: req.call_id,
        workspace_id: req.workspace_id,
        sentiment: low(sentiment).replace(/\s+/g, "_"),
        lead_status: leadStatus,
        call_outcome: parsed.call_outcome || (isVoicemail ? "voicemail" : null),
        is_positive: cfg.positive.map(low).includes(low(sentiment)),
        is_voicemail: isVoicemail,
        is_gatekeeper: isGatekeeper,
        is_ai_screener: isScreener,
        note: parsed.note || (isVoicemail ? "Call reached voicemail - no live conversation." : null),
        appointment_time: appt,
        next_action: parsed.next_action || null,
        interest_score: score,
        analysis_status: parseError ? "failed" : "done",
        analysis_error: parseError,
        analyzed_at: new Date().toISOString(),
    };
}

/** No-Contact Result: calls without a usable transcript skip the AI. */
export function noContactResult(req: AnalysisRequest): AnalysisResult {
    const cfg = req.config;
    const label = (name: string, fb: string) => cfg.sentiments.find((x) => low(x) === name) || fb;
    const status = (re: RegExp, fb: string) => cfg.statuses.find((x) => re.test(x)) || fb;
    const neutral = label("neutral", cfg.sentiments[0]);
    const noContact = status(/no.?answer|busy|no.?contact/i, cfg.statuses[cfg.statuses.length - 1]);
    const reason = low(req.ended_reason);
    const isVoicemail = /voicemail/.test(reason);
    const outcome = isVoicemail ? "voicemail" : /busy/.test(reason) ? "busy" : /no-answer|did-not-answer|ring-timeout|canceled/.test(reason) ? "no_answer" : "short_disconnect";
    const sentiment = isVoicemail ? label("voicemail", neutral) : label("no_answer", neutral);
    return {
        call_id: req.call_id,
        workspace_id: req.workspace_id,
        sentiment: low(sentiment).replace(/\s+/g, "_"),
        lead_status: isVoicemail ? status(/voicemail/i, noContact) : noContact,
        call_outcome: outcome,
        is_positive: false,
        is_voicemail: isVoicemail,
        is_gatekeeper: false,
        is_ai_screener: false,
        note: isVoicemail ? "Call reached voicemail - no live conversation." : `No conversation took place (ended: ${req.ended_reason || "unknown"}).`,
        appointment_time: null,
        next_action: "Retry at a different time of day.",
        interest_score: 0,
        analysis_status: "skipped",
        analysis_error: null,
        analyzed_at: new Date().toISOString(),
    };
}

/**
 * One server claims the analysis of a call for 3 minutes, so two servers (or the webhook and the
 * monitor at the same moment) never pay for the same AI call twice. Works without the lease
 * column too (migration 12 not run yet): then it simply proceeds.
 */
async function claimAnalysis(callId: string): Promise<boolean> {
    const now = new Date();
    try {
        const r = await db.update<any[]>(
            `voice_calls?call_id=${eq(callId)}&analysis_status=in.(pending,failed)&or=(analysis_lease_until.is.null,analysis_lease_until.lt.${now.toISOString()})&select=call_id`,
            { analysis_lease_until: new Date(now.getTime() + 180_000).toISOString() },
        );
        return r.length > 0;
    } catch (e) {
        return /analysis_lease_until|column|PGRST204|42703/i.test((e as Error).message);
    }
}

export async function analyseCall(src: Source, rt: Runtime, row: Record<string, any>) {
    const req = buildAnalysisRequest(src, rt, row);
    if (!req) return;
    if (!(await claimAnalysis(req.call_id))) return;

    let result: AnalysisResult;
    let ai: AiInfo | null = null;
    if (req.has_transcript) {
        const c = await classifyCall(req, rt.llm);
        ai = c.ai;
        result = parseAnalysis(req, c.output, c.error);
    } else {
        result = noContactResult(req);
    }

    const s = rt.settings || {};
    await Promise.all([
        db.rpc("voice_complete_call", { p: result }),
        sendCallAlerts(req, result, rt),
        logRun({
            workspace_id: result.workspace_id,
            workflow: "sentiment",
            event: result.analysis_status === "done" ? "analysed" : result.analysis_status === "failed" ? "error" : "skipped",
            status: result.analysis_status === "failed" ? "error" : "ok",
            call_id: result.call_id,
            summary: `${result.lead_status || ""} · ${result.sentiment || ""}${result.analysis_error ? ` · ${result.analysis_error}` : ""}`,
            details: {
                preset_id: s.preset_id || "custom",
                prompt_source: s.analysis_prompt ? "agent" : "built-in default",
                stages_used: s.lead_statuses || [],
                ai,
                lead_status: result.lead_status,
                sentiment: result.sentiment,
                is_positive: result.is_positive,
                interest_score: result.interest_score,
                email_alert_to: (s.alert_emails || []).length,
                error: result.analysis_error || null,
            },
        }),
    ]);
    await db.update(`voice_calls?call_id=${eq(req.call_id)}`, { analysis_lease_until: null }).catch(() => undefined);
}
