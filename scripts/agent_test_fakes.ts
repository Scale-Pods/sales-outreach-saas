// A stand-in for Supabase, Meta and the AI model, shared by the two agent tests. Nothing real is called.
import crypto from "node:crypto";

export type Row = Record<string, any>;

export const fake = {
    tables: {} as Record<string, Row[]>,
    /** every system prompt the model was given, newest last */
    prompts: [] as { system: string; body: any }[],
    /** what the model answers when asked to write a reply */
    answer: "Happy to help. Would a short call work?" as string,
    /** how the model sorts a message */
    sorter: (text: string): string => (text.includes("?") ? "question" : "lead"),
    /** "to" numbers and texts sent through Meta */
    sent: [] as { to: string; text: string }[],
    /** every write to the database: "POST messages", "PATCH campaign_leads" */
    writes: [] as string[],
    credits: 1000,
    fail: {} as { model?: number },
};

export const table = (name: string) => (fake.tables[name] ??= []);
let clock = Date.now() - 600_000;
export const tick = () => new Date((clock += 7)).toISOString();

const unquote = (s: string) => s.replace(/^"|"$/g, "");
const cellOf = (row: Row, key: string) => (key.includes("->>") ? row[key.split("->>")[0]]?.[key.split("->>")[1]] : row[key]) ?? null;

function test(row: Row, key: string, raw: string): boolean {
    const dot = raw.indexOf(".");
    let op = raw.slice(0, dot);
    let val = raw.slice(dot + 1);
    let negate = false;
    if (op === "not") {
        negate = true;
        const next = val.indexOf(".");
        op = val.slice(0, next);
        val = val.slice(next + 1);
    }
    const cell = cellOf(row, key);
    const list = () => val.replace(/^\(|\)$/g, "").split(",").map(unquote);
    const like = () => new RegExp(`^${val.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[*%]/g, ".*")}$`, op === "ilike" ? "i" : "");
    const hit =
        op === "eq" ? String(cell) === val
        : op === "neq" ? String(cell) !== val
        : op === "gt" ? cell !== null && String(cell) > val
        : op === "gte" ? cell !== null && String(cell) >= val
        : op === "lt" ? cell !== null && String(cell) < val
        : op === "lte" ? cell !== null && String(cell) <= val
        : op === "is" ? (val === "null" ? cell === null : String(cell) === val)
        : op === "in" ? list().includes(String(cell))
        : op === "like" || op === "ilike" ? like().test(String(cell ?? ""))
        : true;
    return negate ? !hit : hit;
}

function matches(row: Row, sp: URLSearchParams) {
    for (const [key, raw] of sp) {
        if (["select", "order", "limit", "on_conflict", "offset", "columns"].includes(key)) continue;
        if (key === "or") {
            const parts = raw.replace(/^\(|\)$/g, "").split(/,(?![^(]*\))/);
            if (!parts.some((p) => { const i = p.indexOf("."); return test(row, p.slice(0, i), p.slice(i + 1)); })) return false;
        } else if (!test(row, key, raw)) return false;
    }
    return true;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Related rows that a select names, like leads(...) or campaigns ( id, name ). */
function withRelations(rows: Row[], select: string) {
    const relations: [string, string, string][] = [["leads", "lead_id", "leads"], ["campaigns", "campaign_id", "campaigns"]];
    return rows.map((r) => {
        const out = { ...r };
        for (const [name, key, from] of relations) if (new RegExp(`\\b${name}\\s*\\(`).test(select)) out[name] = table(from).find((x) => x.id === r[key]) ?? null;
        return out;
    });
}

function database(url: URL, init: RequestInit) {
    const name = url.pathname.replace("/rest/v1/", "");
    const method = (init.method || "GET").toUpperCase();
    const single = String(new Headers(init.headers).get("accept") || "").includes("vnd.pgrst.object");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (name === "rpc/check_rate_limit") return json(200, [{ allowed: true, hit_count: 1, retry_after_seconds: 0 }]);
    if (name === "rpc/charge_ai_credits") {
        fake.credits -= Math.min(fake.credits, body.p_credits);
        return json(200, { ok: true, charged: body.p_credits, available: fake.credits });
    }
    if (name.startsWith("rpc/")) return json(404, { code: "PGRST202", message: "could not find the function" });
    if (name === "workspace_ai_credits") {
        const row = { balance: fake.credits, reserved: 0 };
        return json(200, single ? row : [row]);
    }
    const sp = url.searchParams;
    const reply = (status: number, rows: Row[]) => {
        const out = withRelations(rows, sp.get("select") || "");
        const headers = { "content-type": "application/json", "content-range": `0-${Math.max(0, out.length - 1)}/${out.length}` };
        if (method === "HEAD") return new Response(null, { status: 200, headers });
        if (single) return out.length ? new Response(JSON.stringify(out[0]), { status, headers }) : json(406, { code: "PGRST116", message: "no rows" });
        return new Response(JSON.stringify(out), { status, headers });
    };
    if (method === "GET" || method === "HEAD") {
        let rows = table(name).filter((r) => matches(r, sp));
        const order = sp.get("order")?.split(",")[0];
        if (order) {
            const [col, dir] = order.split(".");
            rows = [...rows].sort((a, b) => (a[col] > b[col] ? 1 : -1) * (dir === "desc" ? -1 : 1));
        }
        if (sp.get("limit")) rows = rows.slice(0, Number(sp.get("limit")));
        return reply(200, rows);
    }
    fake.writes.push(`${method} ${name}`);
    if (method === "POST") {
        const keys = sp.get("on_conflict")?.split(",");
        const out = (Array.isArray(body) ? body : [body]).map((r: Row) => {
            const old = keys && table(name).find((x) => keys.every((k) => String(x[k]) === String(r[k])));
            if (old) return Object.assign(old, r);
            const row = { id: crypto.randomUUID(), created_at: tick(), ...(name === "channel_messages" ? { sent_at: new Date().toISOString() } : {}), ...r };
            table(name).push(row);
            return row;
        });
        return reply(201, out);
    }
    if (method === "PATCH") {
        const rows = table(name).filter((r) => matches(r, sp));
        for (const r of rows) Object.assign(r, body);
        return reply(200, rows);
    }
    if (method === "DELETE") {
        fake.tables[name] = table(name).filter((r) => !matches(r, sp));
        return new Response(null, { status: 204 });
    }
    return json(405, {});
}

function model(init: RequestInit) {
    const body = JSON.parse(String(init.body));
    const usage = { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 };
    const answer = (content: string) => json(200, { choices: [{ message: { content }, finish_reason: "stop" }], usage });
    const schema = body.response_format?.json_schema?.name;
    if (schema === "inbound_reply_triage") {
        const all = String(body.messages.at(-1)?.content || "");
        const text = all.split("<untrusted_prospect_email>").pop()!.split("</untrusted_prospect_email>")[0].trim();
        const intent = fake.sorter(text);
        return answer(JSON.stringify({ crm_intent: intent, confidence: intent === "lead" ? 0.4 : 0.92, is_auto_reply_prob: 0, needs_escalation_prob: 0, urgency_score: 1, reasoning: "test" }));
    }
    // the Unibox sorter, which asks for named answers
    if (body.response_format?.type === "json_object" && !String(body.messages[0]?.content).includes('"reply_body"')) {
        const all = String(body.messages.at(-1)?.content || "");
        const text = all.split("<untrusted_prospect_email>").pop()!.split("</untrusted_prospect_email>")[0].trim();
        return answer(JSON.stringify({ answers: { crm_intent: { choice: fake.sorter(text), confidence: fake.sorter(text) === "unsubscribe" ? 0.99 : 0.92 }, is_auto_reply: { noul: 0 }, needs_escalation: { noul: 0 }, urgency: { score: 1 } } }));
    }
    fake.prompts.push({ system: String(body.messages[0]?.content || ""), body });
    if (fake.fail.model) return json(fake.fail.model, { error: { message: "model is down" } });
    return answer(fake.answer);
}

export function installFakes() {
    process.env.SUPABASE_URL = "http://supabase.test";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.META_APP_SECRET = "app-secret";
    process.env.META_SYSTEM_USER_TOKEN = "system-token";
    process.env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID = "PLATFORM_PHONE";
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
    for (const k of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY", "AI_WORKSPACE_MONTHLY_BUDGET_USD", "AI_TEST_MOCK"]) delete process.env[k];
    globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
        const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
        if (url.host === "supabase.test") return database(url, init);
        if (url.host === "graph.facebook.com") {
            const body = JSON.parse(String(init.body || "{}"));
            // only messages count: typing dots and media downloads go to Meta too
            if (body.typing_indicator || !body.to) return json(200, { success: true });
            fake.sent.push({ to: body.to, text: body.text?.body ?? "" });
            return json(200, { messages: [{ id: `wamid.out.${fake.sent.length}.${crypto.randomUUID()}` }] });
        }
        if (url.host === "api.openai.com") return model(init);
        // alerts, webhooks and anything else: accepted and ignored
        return json(200, {});
    }) as typeof fetch;
}

export function resetFakes(tables: Record<string, Row[]>) {
    fake.tables = tables;
    fake.prompts.length = 0;
    fake.sent.length = 0;
    fake.writes.length = 0;
    fake.answer = "Happy to help. Would a short call work?";
    fake.sorter = (text) => (text.includes("?") ? "question" : "lead");
    fake.credits = 1000;
    fake.fail = {};
}

let passed = 0;
let failed = 0;
export function check(ok: unknown, name: string) {
    if (ok) passed++;
    else {
        failed++;
        console.log(`✗ ${name}`);
        return;
    }
    if (process.env.VERBOSE) console.log(`✓ ${name}`);
}
export function done() {
    console.log(`${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}
