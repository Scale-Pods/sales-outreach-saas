process.env.SUPABASE_URL = "http://fake.supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-service-key";
process.env.APP_PUBLIC_URL = "https://app.example.test";
import { createHmac } from "node:crypto";

const WS = "11111111-1111-4111-8111-111111111111";
const vault = new Map<string, any>();
const dnxCalls: string[] = [];
const patches: string[] = [];
let walletOk = true;
let walletBalance = 1250.5;
const j = (b: any, s = 200) => new Response(JSON.stringify(b), { status: s });

globalThis.fetch = (async (url: any, init: any = {}) => {
  const u = String(url);
  const body = init.body ? JSON.parse(init.body) : undefined;
  if (u.startsWith("http://fake.supabase.test/rest/v1/rpc/")) {
    const fn = u.split("/rpc/")[1];
    if (fn === "voice_set_credential") { vault.set(`${body.p_workspace_id}:${body.p_provider}`, { ...body.p_secret }); return j(null); }
    if (fn === "voice_get_credential") return j(vault.get(`${body.p_workspace_id}:${body.p_provider}`) ?? null);
    if (fn === "voice_delete_credential") { vault.delete(`${body.p_workspace_id}:${body.p_provider}`); return j(null); }
    return j(null);
  }
  if (u.startsWith("http://fake.supabase.test")) {
    const m = init.method ?? "GET";
    if (m !== "GET") patches.push(`${m} ${u.replace("http://fake.supabase.test/rest/v1/", "")} ${init.body ?? ""}`);
    if (m === "GET" && u.includes("workspace_voice_settings")) return j([{ max_concurrent: 8 }]);
    if (m === "PATCH" && u.includes("campaigns?")) return j([{ id: "c1" }]);
    return j([]);
  }
  if (u.startsWith("https://api.dialnexa.com/v1")) {
    const path = u.replace("https://api.dialnexa.com/v1", "");
    dnxCalls.push(`${init.method ?? "GET"} ${path}`);
    if (!/^Bearer dnx_good/.test(init.headers?.Authorization ?? "")) return j({ message: "bad key" }, 401);
    if (path === "/auth/validate") return j({ success: true });
    if (path === "/billing/wallet") return j(walletOk ? { success: true, data: { balance_inr: walletBalance, expiring_soon_inr: 0, next_expiry_at: null } } : { message: "none" }, walletOk ? 200 : 404);
    if (path.startsWith("/organization-phone-numbers") && !path.includes("plivo") && !path.includes("purchase")) return j({ success: true, data: [] });
    if (path === "/user-webhooks" && init.method === "POST") return j({ success: true, data: { webhook: { id: "wh_1" } } });
    if (path === "/phone-number-pricing") return j({ success: true, data: [{ telephony_provider_id: "tp1", country_iso: "IN", country_name: "India", credit_cost: 5, telephonyProvider: { name: "Plivo" } }, { telephony_provider_id: "tp2", country_iso: "US", country_name: "United States", credit_cost: 9, telephonyProvider: { name: "Plivo" } }] });
    if (path.startsWith("/organization-phone-numbers/plivo-numbers")) {
      const t = new URL("http://x" + path).searchParams.get("type");
      const c = new URL("http://x" + path).searchParams.get("country_iso");
      // the US sells local and toll-free only; "mobile" is an error there, like on the real service
      if (c === "US" && t === "mobile") return j({ message: "mobile not available" }, 400);
      if (c === "US") return j({ success: true, data: { objects: t === "local" ? [{ number: "12025550101", type: "local", voice_enabled: true }] : [{ number: "18005550102", type: "tollfree", voice_enabled: true }] } });
      return j({ success: true, data: { objects: [{ number: "918012345678", type: "local", monthly_rental_rate: "300", voice_enabled: true }] } });
    }
    if (path === "/organization-phone-numbers/purchase") return j({ success: true, data: { organizationPhoneNumber: { id: "phn_abc" }, status: "active" } });
    if (path === "/calls" && init.method === "POST") return j({ success: true, data: { id: "call_xyz" } });
    if (path.startsWith("/calls/call_xyz")) return j({ id: "call_xyz", status: "completed", duration: "74", call_direction: "outbound", to_number: "+919876543210", agent_id: "agent_1", called_time: "2026-12-21T10:00:00Z", billing: { total_amount_inr: 8.5, line_items: [] } });
    return j({ message: "not stubbed " + path }, 404);
  }
  return j({}, 404);
}) as any;

const out: string[] = [];
const ok = (n: string, v: boolean) => out.push(`${v ? "PASS" : "FAIL"} ${n}`);

async function main() {
  const d = await import("../lib/voice/dialnexa/server");
  // 1 bad key refused, nothing saved
  let bad = false; try { await d.connectDialnexa(WS, "dnx_bad_key_0000"); } catch { bad = true; }
  ok("bad key rejected", bad && !vault.has(`${WS}:dialnexa`));
  // 2 good key connects, saves, registers webhook
  const c = await d.connectDialnexa(WS, "dnx_good_key_1234");
  const saved = vault.get(`${WS}:dialnexa`);
  ok("good key saved to vault", saved?.apiKey === "dnx_good_key_1234");
  ok("webhook registered with secret", c.webhook && saved.webhookId === "wh_1" && saved.webhookSecret?.length === 64);
  ok("wallet balance read", c.balanceInr === 1250.5);
  ok("dialnexaKey reads it back", (await d.dialnexaKey(WS)) === "dnx_good_key_1234");
  // 3 countries
  const countries = await d.dialnexaCountries("dnx_good_key_1234");
  ok("countries: India first, US present", countries[0]?.iso === "IN" && countries.some((x) => x.iso === "US"));
  // 4 search + buy
  const s = await d.searchDialnexaNumbers("dnx_good_key_1234", { country: "IN", type: "local" });
  ok("number search", s.numbers.length === 1 && s.numbers[0].display === "+918012345678");
  const b = await d.buyDialnexaNumber(WS, "dnx_good_key_1234", { phoneNumber: "+918012345678", countryISO: "IN" });
  ok("buy number", b.id === "phn_abc" && b.status === "active");
  let badBuy = false; try { await d.buyDialnexaNumber(WS, "dnx_good_key_1234", { phoneNumber: "123", countryISO: "IN" }); } catch { badBuy = true; }
  ok("buy rejects a short number", badBuy);
  let noCountry = false; try { await d.buyDialnexaNumber(WS, "dnx_good_key_1234", { phoneNumber: "850123456789", countryISO: "KP" }); } catch { noCountry = true; }
  ok("buy rejects an unsold country", noCountry);
  // 4b US numbers: "any" finds local + toll-free even though mobile errors; a mobile-only search falls back to the other types
  const usNums = await d.searchDialnexaNumbers("dnx_good_key_1234", { country: "US", type: "any" });
  ok("US any-type search finds local and toll-free", usNums.numbers.length === 2 && usNums.numbers.some((n) => n.type === "tollfree"));
  let usMobileThrew = false; try { await d.searchDialnexaNumbers("dnx_good_key_1234", { country: "US", type: "mobile" }); } catch { usMobileThrew = true; }
  ok("US mobile alone errors (so the route falls back to any)", usMobileThrew);
  const india = await d.searchDialnexaNumbers("dnx_good_key_1234", { country: "IN", type: "any" });
  ok("India any-type search is de-duplicated", india.numbers.length === 1);
  // 5 place call + fetch call + store mapping
  const p = await d.placeDialnexaCall("dnx_good_key_1234", { agentId: "agent_1", phoneNumberId: "phn_abc", to: "+919876543210", variables: { name: "Asha" } });
  ok("place call", p.ok && (p as any).callId === "call_xyz");
  const call = await d.getDialnexaCall("dnx_good_key_1234", "call_xyz");
  const row: any = d.dialnexaStore(call, { workspaceId: WS, transcript: "AI: Hello\nUser: Hi", summary: "Wants a demo" });
  ok("store: completed, 74s, phone, summary", row.outcome_status === "completed" && row.duration_seconds === 74 && row.customer_phone === "+919876543210" && row.summary === "Wants a demo");
  ok("store: cost INR 8.5 -> USD at 85/USD = 0.1", row.cost_usd === 0.1 && row.cost_breakdown.currency === "INR");
  ok("store: transcript kept", !!row.transcript && row.analysis_status === undefined);
  const nope = d.dialnexaStore({ id: "call_n", status: "no_answer", duration: "0" }, { workspaceId: WS });
  ok("store: no answer skips analysis", nope.outcome_status === "no_answer" && (nope as any).analysis_status === "skipped");
  // 6 webhook signature
  const raw = JSON.stringify({ call_id: "xyz", status: "completed" });
  const sig = `sha256=${createHmac("sha256", saved.webhookSecret).update(raw).digest("hex")}`;
  const { secretMatches } = await import("../lib/voice/engine/config");
  ok("webhook signature accepted", secretMatches(sig, `sha256=${createHmac("sha256", saved.webhookSecret).update(raw).digest("hex")}`));
  ok("webhook signature wrong secret refused", !secretMatches(sig, `sha256=${createHmac("sha256", "other").update(raw).digest("hex")}`));
  // 7 reconnect with the same key does not register a second webhook
  const before = dnxCalls.filter((x) => x === "POST /user-webhooks").length;
  await d.connectDialnexa(WS, "dnx_good_key_1234");
  ok("reconnect keeps one webhook", dnxCalls.filter((x) => x === "POST /user-webhooks").length === before);
  // 8 agent body clamps
  const { defaultConfig } = await import("../lib/voice/agents/agent");
  const cfg: any = defaultConfig({ dialnexa: { voiceId: "v", llmId: "l", languageId: "en", languageName: "Hindi" } as any });
  const mk = (ring: number, silence: number, dur: number) => d.dialnexaAgentBody({ id: "a", workspace_id: WS, name: "T", ring_timeout_seconds: ring } as any, { ...cfg, silenceTimeoutSeconds: silence, maxDurationMinutes: dur }, "outbound", "") as any;
  const body: any = mk(99, 5, 90);
  const low: any = mk(2, 40, 0.5);
  console.log("body keys", Object.keys(body).join(","), "|", body.end_call_on_silence_sec, body.max_call_duration_sec, body.ring_duration_sec, "|", low.end_call_on_silence_sec, low.max_call_duration_sec, low.ring_duration_sec);
  ok("agent body clamps silence/duration/ring", body.end_call_on_silence_sec === 15 && body.max_call_duration_sec === 3600 && body.ring_duration_sec === 60 && low.end_call_on_silence_sec === 30 && low.max_call_duration_sec === 60 && low.ring_duration_sec === 10);
  ok("agent body asks for the chosen language", String(body.prompt_text).includes("Speak Hindi") && body.voice_id === "v" && body.llm_id === "l" && body.language_id === "en");
  // 9 disconnect wipes vault
  await d.disconnectDialnexa(WS);
  ok("disconnect removes the key", !vault.has(`${WS}:dialnexa`));
  // 10 maqsam request validation
  const m = await import("../lib/voice/maqsam/request");
  const good = { company: "Acme FZ LLC", licenceNumber: "DED-12345", authority: "Dubai Economy", contactName: "Sara", contactPhone: "+971501234567", contactEmail: "sara@acme.ae", city: "Dubai", numberType: "landline", direction: "both" };
  ok("maqsam request accepted", m.parseMaqsamRequest(good).city === "Dubai");
  for (const [n, bad2] of [["bad phone", { ...good, contactPhone: "0501234567" }], ["bad licence", { ...good, licenceNumber: "!!" }], ["no e-mail", { ...good, contactEmail: "nope" }], ["no city", { ...good, city: "" }], ["no company", { ...good, company: "" }]] as const) {
    let t = false; try { m.parseMaqsamRequest(bad2); } catch { t = true; }
    ok(`maqsam request rejects ${n}`, t);
  }
  const { stackFor } = await import("../lib/voice/stack");
  ok("stack routing IN/AE/US", stackFor("IN") === "dialnexa" && stackFor("AE") === "maqsam_vapi" && stackFor("US") === "twilio_vapi");
  // ---- call lines, provider choice, wallet guard
  const lim = await import("../lib/platform/plan-limits");
  const T = ["free", "basic", "growth", "enterprise"] as const;
  ok("dialnexa ceilings 4/10/25/50", T.map((t) => lim.linesCeiling(lim.PLAN_LIMITS[t], "dialnexa")).join() === "4,10,25,50");
  ok("vapi setups keep their own ceiling (50)", T.every((t) => lim.linesCeiling(lim.PLAN_LIMITS[t], "twilio_vapi") === 50 && lim.linesCeiling(lim.PLAN_LIMITS[t], "maqsam_vapi") === 50));
  const { parseProfile } = await import("../lib/voice/stack");
  const base = { company: "Acme", contactName: "Sam", contactPhone: "+12025550123", industry: "Real estate", useCase: "Follow-ups", volume: "Under 500", direction: "outbound" };
  const us: any = parseProfile({ ...base, market: "US" });
  const usDnx: any = parseProfile({ ...base, market: "US", stack: "dialnexa" });
  const inVapi: any = parseProfile({ ...base, market: "IN", stack: "twilio_vapi" });
  const junk: any = parseProfile({ ...base, market: "AE", stack: "bogus" });
  ok("country only recommends: US -> twilio_vapi by default", us.profile.stack === "twilio_vapi");
  ok("US can choose Dialnexa", usDnx.profile.stack === "dialnexa");
  ok("India can choose Vapi + Twilio", inVapi.profile.stack === "twilio_vapi");
  ok("unknown choice falls back to the recommendation", junk.profile.stack === "maqsam_vapi");
  // saved profile with a chosen stack is respected; legacy profile follows the country
  const conc = await import("../lib/voice/engine/concurrency");
  ok("concurrency errors recognised", conc.isConcurrencyBlock(null, "Too many concurrent calls") && conc.isConcurrencyBlock(null, "concurrency limit reached") && !conc.isConcurrencyBlock(null, "invalid number"));
  patches.length = 0;
  await conc.lowerDialnexaLines(WS);
  ok("too many calls: lines halved 8 -> 4", patches.some((x) => x.includes("workspace_voice_settings") && x.includes('"max_concurrent":4')));
  // wallet guard: balance 20 is under the minimum, so the call is put back and campaigns pause, nothing is dialled
  walletOk = true; walletBalance = 20;
  vault.set(`${WS}:dialnexa`, { apiKey: "dnx_good_key_1234" });
  const sched = await import("../lib/voice/engine/call-scheduler");
  patches.length = 0; dnxCalls.length = 0;
  const due: any = { attempt_id: "22222222-2222-4222-8222-222222222222", workspace_id: WS, assistant_id: "agent_1", phone_number_id: "phn_abc", customer_phone: "+919876543210", call_no: 1, campaign_id: "c1", customer_name: "Asha", custom_fields: {} };
  const placed = await sched.placeDialnexa(due);
  ok("low wallet: call not dialled", placed === false && !dnxCalls.includes("POST /calls"));
  ok("low wallet: call kept for later", patches.some((x) => x.includes("voice_call_attempts") && x.includes("Waiting: Dialnexa balance is low")));
  ok("low wallet: campaigns paused", patches.some((x) => x.includes("campaigns?") && x.includes('"status":"paused"')));
  // enough balance: the call goes out as before
  const WS2 = "33333333-3333-4333-8333-333333333333";
  walletBalance = 500;
  vault.set(`${WS2}:dialnexa`, { apiKey: "dnx_good_key_1234" });
  dnxCalls.length = 0;
  const placed2 = await sched.placeDialnexa({ ...due, workspace_id: WS2 });
  ok("enough balance: call is dialled", placed2 === true && dnxCalls.includes("POST /calls"));
  console.log(out.join("\n"));
}
main().catch((e) => { console.log(out.join("\n")); console.log("CRASH", e); });
