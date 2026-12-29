// The "send a template" and "follow up later" reply rules, from Meta's webhook to what is sent or kept,
// with a stand-in database, Meta and model. Nothing real is called.
// Run: npx tsx scripts/test_whatsapp_reply_actions.ts
import crypto from "node:crypto";
import { check, done, fake, installFakes, resetFakes, table, tick, type Row } from "./agent_test_fakes";

installFakes();
process.env.WHATSAPP_AI_REPLY_WAIT_SECONDS = "0";

const WS = "11111111-1111-4111-8111-111111111111";
const C = "+919800000001";
const HOUR = 3600_000;

const rule = (intent: string, action: string, extra: Row = {}) => ({ id: `t_${intent}`, name: intent, intent, keywords: "", action, prompt: "", delayMinutes: 0, enabled: true, ...extra });
const PRICES = { templateName: "sales_prices", templateLanguage: "en", templateParams: ["{{first_name}}", "{{company}}|default:your team"] };

async function main() {
    const { POST } = await import("../app/api/webhooks/whatsapp/route");
    const { settleDeferred } = await import("../lib/whatsapp/defer");
    const { sendDueDrafts, decideDraft } = await import("../lib/whatsapp/ai-drafts");
    const { setHold } = await import("../lib/whatsapp/holds");
    const { runTestChat } = await import("../lib/whatsapp/test-chat");
    const { __resetCreditCache } = await import("../lib/credits/charge");
    const { encryptSecret } = await import("../lib/whatsapp/connections");

    let phones = 0;
    let phone = "";
    /** A workspace with one number, one approved template, one lead in one running campaign. */
    const setup = (triggers: Row[], ai: Row = {}, lead: Row = {}) => {
        phones++;
        phone = `30${phones}`;
        resetFakes({
            workspaces: [{ id: WS, name: "Acme" }],
            whatsapp_connections: [{ id: `conn-${phone}`, workspace_id: WS, phone_number_id: phone, display_phone_number: `+91${phone}`, status: "active", is_default: true, access_token_encrypted: encryptSecret("number-token"), messaging_limit_tier: "TIER_250", quality_rating: "GREEN" }],
            workspace_settings: [
                { workspace_id: WS, key: "whatsapp.ai", value: { requireApprovalFirst: false, maxAutoReplies: 50, businessHoursOnly: false, triggers, ...ai } },
                { workspace_id: WS, key: "whatsapp.kb", value: { companyBrief: "Acme sells outreach software.", faqs: [] } },
            ],
            whatsapp_templates: [{ id: "tpl1", workspace_id: WS, connection_id: `conn-${phone}`, name: "sales_prices", language: "en", status: "APPROVED", category: "UTILITY", body_text: "Hi {{1}}, here are our prices for {{2}}." }],
            leads: [{ id: "lead1", workspace_id: WS, first_name: "Priya", phone_e164: C, ...lead }],
            campaigns: [{ id: "camp1", workspace_id: WS, channel: "whatsapp", stop_on_reply: true }],
            campaign_leads: [{ id: "en1", workspace_id: WS, campaign_id: "camp1", lead_id: "lead1", status: "sent", next_send_at: new Date(Date.now() + HOUR).toISOString() }],
        });
        __resetCreditCache();
    };

    async function arrives(message: Row, from = C) {
        const raw = JSON.stringify({
            entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: phone }, contacts: [{ wa_id: from.slice(1), profile: { name: "Priya" } }], messages: [{ id: `wamid.in.${crypto.randomUUID()}`, from: from.slice(1), timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }],
        });
        const signature = `sha256=${crypto.createHmac("sha256", "app-secret").update(raw).digest("hex")}`;
        const res = await POST(new Request("http://app.test/api/webhooks/whatsapp", { method: "POST", body: raw, headers: { "x-hub-signature-256": signature } }));
        await settleDeferred();
        return res.status;
    }
    const text = (body: string) => ({ type: "text", text: { body } });
    const open = () => table("whatsapp_ai_drafts").filter((d) => d.status === "pending" || d.status === "scheduled");
    const templates = () => table("channel_messages").filter((m) => m.direction === "outbound" && m.message_type === "template");
    const enrolment = () => table("campaign_leads")[0].status;
    /** the draft's time has come */
    const comesDue = async () => {
        for (const d of open()) if (d.status === "scheduled") d.send_at = new Date(Date.now() - 1000).toISOString();
        return sendDueDrafts();
    };

    /* ── send a template ── */
    const price = [rule("pricing", "template", PRICES)];
    setup(price);
    await arrives(text("How much does it cost?"));
    check(enrolment() === "replied", "a reply that matches a rule stops the lead's campaign");
    check(templates().length === 1 && /sales_prices\] Priya \| your team/.test(templates()[0].body) && templates()[0].meta.ai === true, "approval off: the template goes, filled in, with the if-empty text");
    check(!open().length && !fake.prompts.length, "and no AI reply is written");

    setup(price, {}, { company: "Zeta" });
    await arrives(text("How much does it cost?"));
    check(/Priya \| Zeta/.test(templates()[0]?.body), "the lead's own details are used");

    setup(price, { requireApprovalFirst: true });
    await arrives(text("How much does it cost?"));
    check(!templates().length && open().length === 1 && open()[0].status === "pending" && open()[0].body === "Hi Priya, here are our prices for your team.", "approve first: it waits, showing what they would read");
    let decided = await decideDraft({ workspaceId: WS, id: open()[0].id, send: true, text: "something else", email: "me@acme.test" });
    check(decided.ok && templates().length === 1 && /Priya \| your team/.test(templates()[0].body), "approving sends the template as it is, whatever text came with it");

    setup(price);
    table("whatsapp_templates")[0].parameter_format = "NAMED";
    table("whatsapp_templates")[0].components = [{ type: "BODY", text: "Hi {{first_name}}, prices for {{company}}." }];
    table("whatsapp_templates")[0].body_text = "Hi {{first_name}}, prices for {{company}}.";
    table("whatsapp_ai_drafts");
    await arrives(text("How much does it cost?"));
    check(templates().length === 1 && /Priya \| your team/.test(templates()[0].body), "a template with named variables is filled too");

    setup(price, {}, { first_name: null });
    await arrives(text("How much does it cost?"));
    check(/Priya \| /.test(templates()[0]?.body ?? ""), "with no name in the lead list, their WhatsApp name is used");

    setup([rule("pricing", "template")]);
    await arrives(text("How much does it cost?"));
    check(!templates().length && !open().length && fake.sent.length === 1 && enrolment() === "replied", "no template chosen: the AI answers instead, the campaign still stops");

    setup(price);
    table("whatsapp_templates")[0].status = "PENDING";
    await arrives(text("How much does it cost?"));
    check(!templates().length && !open().length && fake.sent.length === 1 && /passed it to our team/.test(fake.sent[0].text), "a template that isn't approved is not sent, and they're told the team has their message");

    setup([rule("pricing", "template", { ...PRICES, templateParams: ["{{first_name}}", "{{company}}"] })]);
    await arrives(text("How much does it cost?"));
    check(!templates().length && !open().length, "a value the lead doesn't have: not sent with a gap");

    setup(price);
    await arrives(text("STOP"));
    check(!templates().length && !open().length && enrolment() === "unsubscribed", "stop beats the rules");

    setup([rule("pricing", "template", { ...PRICES, delayMinutes: 30 })]);
    await arrives(text("How much does it cost?"));
    check(!templates().length && open()[0]?.status === "scheduled" && open()[0]?.template?.name === "sales_prices", "with a wait it is kept for later");
    await comesDue();
    check(templates().length === 1, "and goes when due");

    setup([rule("pricing", "template", { ...PRICES, delayMinutes: 30 })]);
    await arrives(text("How much does it cost?"));
    await arrives(text("Actually never mind"));
    await comesDue();
    check(!templates().length && !open().length, "another message cancels a waiting template");

    setup(price, { maxAutoReplies: 1 });
    await arrives(text("How much does it cost?"));
    await arrives(text("What is the price again?"));
    check(templates().length === 1 && !table("contact_holds").length && /passed it to our team/.test(fake.sent.at(-1)?.text ?? ""), "the daily limit of automatic replies holds for templates too, and they're told");

    /* ── follow up later ── */
    const LATER = rule("not_now", "schedule_followup", { ...PRICES, delayMinutes: 3 * 1440 });
    const due = () => open()[0] && Math.round((Date.parse(open()[0].send_at) - Date.now()) / 86_400_000);
    setup([LATER]);
    await arrives(text("Not now, maybe later"));
    check(enrolment() === "replied" && !templates().length && !fake.sent.length, "not now: the campaign stops and nothing is sent at once");
    check(open().length === 1 && open()[0].status === "scheduled" && due() === 3, "the follow-up is kept for three days on");
    await sendDueDrafts();
    check(!templates().length, "and doesn't go early");
    await comesDue();
    check(templates().length === 1 && /here are our prices|sales_prices/.test(templates()[0].body) && !open().length, "when due, the template goes, although the 24 hours have their own limit");

    setup([LATER], { requireApprovalFirst: true });
    await arrives(text("Not now, maybe later"));
    check(open()[0]?.status === "scheduled", "approve first: still kept for its day");
    await comesDue();
    check(!templates().length && open()[0]?.status === "pending", "when due it waits for a person instead of going");
    const okd = await decideDraft({ workspaceId: WS, id: open()[0].id, send: true, email: "me@acme.test" });
    check(okd.ok && templates().length === 1, "and goes on their OK");

    for (const [what, message] of [["another message", text("Can you send details today?")], ["a plain thanks", text("thanks")], ["a voice note", { type: "audio", audio: { id: "v1", mime_type: "audio/ogg" } }], ["STOP", text("STOP")]] as const) {
        setup([LATER]);
        await arrives(text("Not now, maybe later"));
        await arrives(message);
        await comesDue();
        check(!templates().length && !open().length, `${what} drops a waiting follow-up`);
    }
    setup([LATER]);
    await arrives(text("Not now, maybe later"));
    await arrives({ type: "reaction", reaction: { message_id: "wamid.x", emoji: "👍" } });
    table("channel_messages").at(-1)!.sent_at = new Date(Date.now() + 1000).toISOString();
    await comesDue();
    check(templates().length === 1, "a thumbs-up doesn't drop it");

    setup([LATER], { requireApprovalFirst: true });
    await arrives(text("Not now, maybe later"));
    await comesDue();
    await arrives(text("STOP"));
    check(!open().length, "STOP also removes one waiting for approval");

    setup([LATER]);
    await arrives(text("Not now, maybe later"));
    await setHold({ workspaceId: WS, contact: C, days: 7, reason: "Taken over in Conversations", leadId: null });
    await comesDue();
    check(!templates().length, "a teammate taking the chat stops it");

    setup([LATER]);
    await arrives(text("Not now, maybe later"));
    table("global_blocklist").push({ id: "b1", workspace_id: WS, value: C, type: "phone", resubscribed_at: null });
    await comesDue();
    check(!templates().length && !open().length, "an opt-out recorded elsewhere stops it");

    setup([LATER], {}, { email: "priya@zeta.test" });
    await arrives(text("Not now, maybe later"));
    table("contact_events").push({ id: "e1", workspace_id: WS, address: "priya@zeta.test", kind: "reply", channel: "email", occurred_at: new Date(Date.now() + 1000).toISOString() });
    await comesDue();
    check(!templates().length, "a reply by e-mail stops it too");

    setup([LATER]);
    await arrives(text("Not now, maybe later"));
    table("whatsapp_connections")[0].messaging_limit_tier = "TIER_1";
    table("channel_messages").push({ id: "other", workspace_id: WS, channel: "whatsapp", direction: "outbound", message_type: "template", status: "sent", contact: "+919800000009", connection_id: `conn-${phone}`, sent_at: new Date().toISOString() });
    table("channel_messages").find((m) => m.direction === "inbound")!.sent_at = new Date(Date.now() - 30 * HOUR).toISOString();
    await comesDue();
    check(!templates().filter((m) => m.contact === C).length && open()[0]?.status === "scheduled" && Date.parse(open()[0].send_at) > Date.now(), "outside 24 hours with today's limit used up, it waits and tries again");

    const TEXT = rule("not_now", "schedule_followup", { delayMinutes: 240 });
    setup([TEXT]);
    fake.answer = "Hi Priya, checking back as promised.";
    await arrives(text("Not now, maybe later"));
    check(!fake.sent.length && open()[0]?.body === "Hi Priya, checking back as promised." && /goes 4 hours from now/.test(fake.prompts[0]?.system), "without a template the AI writes the follow-up for later");
    await comesDue();
    check(fake.sent.length === 1 && /checking back/.test(fake.sent[0].text), "and it goes when due");

    setup([rule("not_now", "schedule_followup", { delayMinutes: 3 * 1440 })]);
    await arrives(text("Not now, maybe later"));
    check(!open().length && fake.sent.length === 1, "three days with no template can't be delivered, so nothing is kept and the message is just answered");
    setup([rule("not_now", "schedule_followup")]);
    await arrives(text("Not now, maybe later"));
    check(!open().length && fake.sent.length === 1 && enrolment() === "replied", "the starting rule with no wait keeps nothing, and the message is answered");

    /* ── the test chat says the same ── */
    setup([LATER, ...price]);
    let t = await runTestChat({ workspaceId: WS, transcript: [{ from: "customer", text: "Not now, maybe later" }] });
    check(t.ok && t.outcome === "later" && /Hi \{\{1\}\}|your team/.test(t.reply ?? "") && /due in 3 days/.test(t.note), "test chat: follow-up");
    t = await runTestChat({ workspaceId: WS, transcript: [{ from: "customer", text: "How much does it cost?" }] });
    check(t.ok && t.outcome === "send" && /here are our prices/.test(t.reply ?? ""), "test chat: template");
    check(!templates().length && !open().length, "the test chat sends and keeps nothing");

    done();
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
