// Plan renewals: credits and send limits follow the subscription, not the calendar. No real database or Razorpay.
// Run: npx tsx scripts/test_plan_cycle.ts
import crypto from "node:crypto";

process.env.SUPABASE_URL = "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_test";
process.env.RAZORPAY_PLAN_PRO_MONTHLY = "plan_pro";

type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};
const T = (n: string) => (tables[n] ??= []);
const rpcCalls: Array<{ fn: string; args: Row }> = [];
let failSubscriptionUpdate = false;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const matches = (row: Row, sp: URLSearchParams) =>
    [...sp].every(([k, raw]) => {
        if (["select", "order", "limit", "on_conflict", "offset", "columns"].includes(k)) return true;
        const [op, ...rest] = raw.split(".");
        const val = rest.join(".");
        return op === "eq" ? String(row[k]) === val : true;
    });

globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.host !== "supabase.test") throw new Error(`unexpected call to ${url.host}`);
    const table = url.pathname.replace("/rest/v1/", "");
    const method = (init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers);
    const one = (rows: Row[]) => (headers.get("accept")?.includes("vnd.pgrst.object") ? (rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, rows));
    if (table.startsWith("rpc/")) {
        rpcCalls.push({ fn: table.slice(4), args: JSON.parse(String(init.body || "{}")) });
        return json(200, { ok: true, granted: true });
    }
    const sp = url.searchParams;
    if (method === "GET" || method === "HEAD") return one(T(table).filter((r) => matches(r, sp)));
    if (method === "POST") {
        const body = JSON.parse(String(init.body));
        const list: Row[] = Array.isArray(body) ? body : [body];
        const conflict = sp.get("on_conflict");
        const out: Row[] = [];
        for (const r of list) {
            const old = conflict ? T(table).find((x) => conflict.split(",").every((c) => x[c] === r[c])) : undefined;
            if (old) {
                if (!headers.get("prefer")?.includes("ignore-duplicates")) out.push(Object.assign(old, r));
            } else {
                const row = { id: crypto.randomUUID(), ...r };
                T(table).push(row);
                out.push(row);
            }
        }
        return one(out);
    }
    if (method === "PATCH") {
        if (table === "workspace_subscriptions" && failSubscriptionUpdate) return json(500, { message: "database is down" });
        const rows = T(table).filter((r) => matches(r, sp));
        for (const r of rows) Object.assign(r, JSON.parse(String(init.body)));
        return one(rows);
    }
    if (method === "DELETE") {
        tables[table] = T(table).filter((r) => !matches(r, sp));
        return new Response(null, { status: 204 });
    }
    return json(405, {});
}) as typeof fetch;

let pass = 0;
let fail = 0;
const ok = (c: unknown, name: string) => (c ? pass++ : (fail++, console.log("FAIL:", name)));
const WS = "11111111-1111-4111-8111-111111111111";
const at = (s: string) => new Date(s);

async function main() {
    const { allowanceWindow, cycleRollover, paidCycleKey } = await import("../lib/email/billing/cycle");
    const { inWorkspaceFolder } = await import("../lib/email/storage-paths");

    // which period
    const sub = { plan_slug: "pro_monthly", subscription_status: "active", current_period_start: "2026-12-18T10:00:00.000Z", current_period_end: "2027-01-18T10:00:00.000Z" };
    const now = at("2026-12-25T00:00:00Z");
    let w = allowanceWindow(sub, "2026-03-05T08:00:00Z", now);
    ok(w.paid && w.start.toISOString() === sub.current_period_start && w.end.toISOString() === sub.current_period_end, "a paying workspace follows its subscription period");
    w = allowanceWindow(null, "2026-03-05T08:00:00Z", now);
    ok(!w.paid && w.start.toISOString() === "2026-12-05T08:00:00.000Z" && w.end.toISOString() === "2027-01-05T08:00:00.000Z", "Free follows the account's monthly anniversary");
    ok(!allowanceWindow({ ...sub, subscription_status: "halted" }, "2026-03-05T08:00:00Z", now).paid, "a halted subscription isn't a paid period");

    // when the send counter starts again
    w = allowanceWindow(sub, null, now);
    let r = cycleRollover(w, "2027-01-01T00:00:00Z", now);
    ok(r && !r.reset && r.resetsAt === sub.current_period_end, "the old 1st-of-month date moves to the renewal date without giving new sends");
    ok(cycleRollover(w, sub.current_period_end, now) === null, "nothing to do inside the period");
    const renewed = { ...sub, current_period_start: "2027-01-18T10:00:00.000Z", current_period_end: "2027-02-18T10:00:00.000Z" };
    r = cycleRollover(allowanceWindow(renewed, null, at("2027-01-18T12:00:00Z")), sub.current_period_end, at("2027-01-18T12:00:00Z"));
    ok(r?.reset && r.resetsAt === renewed.current_period_end, "a recorded renewal starts the count again");
    r = cycleRollover(allowanceWindow(renewed, null, at("2027-01-18T09:00:00Z")), sub.current_period_end, at("2027-01-18T09:00:00Z"));
    ok(r?.reset, "also when the renewal is recorded a little early");
    ok(cycleRollover(allowanceWindow(sub, null, at("2027-01-20T00:00:00Z")), sub.current_period_end, at("2027-01-20T00:00:00Z")) === null, "a period that ended with no renewal never resets on its own");
    ok(cycleRollover(allowanceWindow(null, "2026-03-05T08:00:00Z", at("2027-01-06T00:00:00Z")), "2027-01-05T08:00:00Z", at("2027-01-06T00:00:00Z"))?.reset, "Free resets on its anniversary");
    ok(paidCycleKey("sub_1", new Date(1760000000 * 1000)) === "sub_1:1760000000", "one grant key per period, same form as migration 085");

    // stored file paths
    ok(inWorkspaceFolder(WS, `${WS}/abc/file.png`), "own folder is allowed");
    ok(!inWorkspaceFolder(WS, `22222222-2222-4222-8222-222222222222/file.png`) && !inWorkspaceFolder(WS, `${WS}/../22222222/file.png`) && !inWorkspaceFolder(WS, `${WS}/%2e%2e/x`), "another workspace's file is refused, dots included");

    // the Razorpay webhook
    const { POST } = await import("../app/api/email/razorpay/webhook/route");
    const { NextRequest } = await import("next/server");
    const start = 1760000000;
    const reset = () => {
        tables = {
            workspaces: [{ id: WS, name: "Acme", owner_id: null, created_at: "2026-03-05T08:00:00Z" }],
            workspace_subscriptions: [{ workspace_id: WS, razorpay_subscription_id: "sub_1", plan_slug: "pro_monthly", subscription_status: "active", last_webhook_event_at: 0 }],
        };
        rpcCalls.length = 0;
        failSubscriptionUpdate = false;
    };
    const event = async (name: string, id: string, createdAt: number, secret = "whsec_test", periodStart = start) => {
        const body = JSON.stringify({ event: name, created_at: createdAt, payload: { subscription: { entity: { id: "sub_1", plan_id: "plan_pro", current_start: periodStart, current_end: periodStart + 2_592_000, notes: { app: "sales_saas", workspace_id: WS } } } } });
        const signature = crypto.createHmac("sha256", secret).update(body).digest("hex");
        const res = await POST(new NextRequest("http://app.test/api/email/razorpay/webhook", { method: "POST", body, headers: { "x-razorpay-signature": signature, "x-razorpay-event-id": id } }));
        return res.status;
    };
    const grants = () => rpcCalls.filter((c) => c.fn === "grant_ai_plan_cycle");

    reset();
    ok((await event("subscription.charged", "evt_1", 100)) === 200 && grants().length === 1, "a charge grants the period's credits");
    ok(grants()[0].args.p_credits === 2500 && grants()[0].args.p_mode === "add" && grants()[0].args.p_cycle_key === `sub_1:${start}`, "the plan's own amount, added, keyed to the period");
    reset();
    T("workspace_subscriptions")[0].last_webhook_event_at = 500;
    ok((await event("subscription.charged", "evt_2", 100)) === 200 && grants().length === 1, "a charge that arrives after a newer event still counts");
    reset();
    ok((await event("subscription.charged", "evt_3", 100, "wrong")) === 400 && grants().length === 0, "a forged signature grants nothing");
    reset();
    ok((await event("subscription.activated", "evt_4", 100)) === 200 && grants().length === 0, "activation alone grants nothing");
    reset();
    failSubscriptionUpdate = true;
    ok((await event("subscription.charged", "evt_5", 100)) === 500 && T("razorpay_webhook_events").length === 0, "if saving fails the event isn't marked as seen");
    failSubscriptionUpdate = false;
    ok((await event("subscription.charged", "evt_5", 100)) === 200 && T("razorpay_webhook_events").length === 1, "and Razorpay's retry is applied");

    console.log(`${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
