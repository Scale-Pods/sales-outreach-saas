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

    setup([rule("pricing", "template")]);
    await arrives(text("How much does it cost?"));
    check(!templates().length && !open().length && !fake.sent.length && enrolment() === "replied", "no template chosen: nothing goes, the campaign still stops");

    setup(price);
    table("whatsapp_templates")[0].status = "PENDING";
    await arrives(text("How much does it cost?"));
    check(!templates().length && !open().length && !fake.sent.length, "a template that isn't approved is not sent");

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
    check(templates().length === 1 && table("contact_holds").length === 1, "the daily limit of automatic replies holds for templates too");

    done();
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
