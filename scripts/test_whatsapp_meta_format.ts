// Meta's template format: what the app can edit and send, that an unchanged edit writes back what was
// read, that every rule fires, and that two languages of one name stay two templates.
// The examples are modelled on the payloads in Meta's template documentation. No network is used.
// Run: npx tsx scripts/test_whatsapp_meta_format.ts
import assert from "node:assert/strict";
import { campaignBlockers, editBlockers, orderButtons, sendBlockers, sendComponents, templateSlots, type RawMetaComponent } from "../lib/whatsapp/meta-template";
import { buildPreviewFromTemplate, parseTemplateComponents } from "../lib/whatsapp/template-components";
import { buildComponents, readTemplateForEdit } from "../lib/whatsapp/template-builder";
import { DEFAULT_AUTH, RULES, bodyLength, checkTemplate, type RuleId, type TemplateDraft } from "../lib/whatsapp/template-rules";
import { fetchWabaTemplateStatuses } from "../lib/whatsapp/templates";

let passed = 0, failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
    try {
        await fn();
        passed++;
    } catch (e: any) {
        failed++;
        console.log("FAIL", name, "-", e.message);
    }
}

type Example = { name: string; category: string; parameterFormat?: string; components: RawMetaComponent[]; editable: boolean; sendable: boolean };
const BODY = (text: string, ...samples: string[]) => ({ type: "BODY", text, ...(samples.length ? { example: { body_text: [samples] } } : {}) });

const EXAMPLES: Example[] = [
    {
        name: "custom marketing with link, call and quick reply",
        category: "MARKETING",
        editable: true,
        sendable: true,
        components: [
            { type: "HEADER", format: "TEXT", text: "Our winter sale is on" },
            BODY("Hi {{1}}, our sale runs until Sunday. Reply for details.", "Pablo"),
            { type: "FOOTER", text: "Reply STOP to opt out" },
            { type: "BUTTONS", buttons: [{ type: "URL", text: "View deals", url: "https://www.luckyshrub.com/deals" }, { type: "PHONE_NUMBER", text: "Call us", phone_number: "+15550051310" }, { type: "QUICK_REPLY", text: "Unsubscribe" }] },
        ],
    },
    {
        name: "image header",
        category: "MARKETING",
        editable: true,
        sendable: true,
        components: [{ type: "HEADER", format: "IMAGE", example: { header_handle: ["4::sample"] } }, BODY("Here is our new brochure for your team.")],
    },
    {
        name: "named utility",
        category: "UTILITY",
        parameterFormat: "NAMED",
        editable: true,
        sendable: true,
        components: [
            { type: "BODY", text: "Your reservation for {{number_of_guests}} is confirmed.", example: { body_text_named_params: [{ param_name: "number_of_guests", example: "4" }] } },
            { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Cancel reservation" }] },
        ],
    },
    {
        name: "link with a variable",
        category: "UTILITY",
        editable: true,
        sendable: true,
        components: [BODY("Your order has shipped and is on the way."), { type: "BUTTONS", buttons: [{ type: "URL", text: "Track order", url: "https://example.com/orders/{{1}}", example: ["https://example.com/orders/90210"] }] }],
    },
    {
        name: "header variable",
        category: "MARKETING",
        editable: true,
        sendable: true,
        components: [{ type: "HEADER", format: "TEXT", text: "Our {{1}} is on", example: { header_text: ["Sale"] } }, BODY("Come and see what is new this week.")],
    },
    { name: "location header", category: "MARKETING", editable: true, sendable: true, components: [{ type: "HEADER", format: "LOCATION" }, BODY("Our new shop opens here on Monday.")] },
    {
        name: "coupon code",
        category: "MARKETING",
        editable: true,
        sendable: true,
        components: [BODY("Use the code for money off your order this month."), { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Unsubscribe" }, { type: "COPY_CODE", example: "WINTER25" }] }],
    },
    {
        name: "passcode",
        category: "AUTHENTICATION",
        editable: false,
        sendable: true,
        components: [{ type: "BODY", add_security_recommendation: true }, { type: "FOOTER", code_expiration_minutes: 5 }, { type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE" }] }],
    },
    {
        name: "limited-time offer",
        category: "MARKETING",
        editable: true,
        sendable: true,
        components: [{ type: "LIMITED_TIME_OFFER", limited_time_offer: { text: "Expiring offer", has_expiration: true } }, BODY("Book this week and save on your trip.")],
    },
    { name: "carousel", category: "MARKETING", editable: false, sendable: false, components: [BODY("Here are this week's picks for you."), { type: "CAROUSEL", cards: [] }] },
    { name: "call permission", category: "MARKETING", editable: true, sendable: true, components: [BODY("May we call you about your order?"), { type: "CALL_PERMISSION_REQUEST" }] },
    { name: "a setting the editor doesn't know", category: "MARKETING", editable: false, sendable: true, components: [{ ...BODY("Hello from the whole team."), tap_target: "x" }] },
];

/** What the editor writes when a template is opened and submitted without changes. */
function unchangedEdit(e: Example) {
    const p = parseTemplateComponents(e.components);
    const media = p.headerFormat === "IMAGE" || p.headerFormat === "VIDEO" || p.headerFormat === "DOCUMENT";
    return buildComponents({
        name: "sales_x",
        category: e.category as TemplateDraft["category"],
        language: "en",
        kind: p.kind,
        variableType: p.variableType,
        headerSample: p.headerSample,
        offerText: p.offerText,
        offerExpires: p.offerExpires,
        headerFormat: p.headerFormat,
        headerText: p.headerText,
        headerMediaHandle: media ? e.components[0].example.header_handle[0] : null,
        body: p.body,
        samples: p.samples,
        footer: p.footer,
        buttons: p.buttons,
    });
}

async function main() {
    for (const e of EXAMPLES) {
        await test(`${e.name}: edit and send verdicts`, () => {
            const shape = { components: e.components, category: e.category, parameterFormat: e.parameterFormat };
            assert.equal(editBlockers(shape).length === 0, e.editable, `editable: ${editBlockers(shape).join("; ")}`);
            assert.equal(sendBlockers(shape).length === 0, e.sendable, `sendable: ${sendBlockers(shape).join("; ")}`);
        });
        if (e.editable) await test(`${e.name}: an unchanged edit writes back exactly what was read`, () => assert.deepEqual(unchangedEdit(e), e.components));
    }

    await test("a send supplies every value the template asks for, in Meta's shape", () => {
        const of = (name: string) => {
            const e = EXAMPLES.find((x) => x.name === name)!;
            return { components: e.components, category: e.category, parameterFormat: e.parameterFormat };
        };
        const sent = (name: string, values: string[]) => {
            const out = sendComponents(of(name), values);
            assert.ok("components" in out, "missing" in out ? out.missing : "");
            return out.components;
        };
        assert.deepEqual(sent("named utility", ["4"]), [{ type: "body", parameters: [{ type: "text", parameter_name: "number_of_guests", text: "4" }] }]);
        assert.deepEqual(sent("link with a variable", ["https://example.com/orders/90210"]), [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "90210" }] }]);
        assert.deepEqual(sent("header variable", ["Sale"]), [{ type: "header", parameters: [{ type: "text", text: "Sale" }] }]);
        assert.deepEqual(sent("coupon code", ["SAVE20"]), [{ type: "button", sub_type: "copy_code", index: "1", parameters: [{ type: "coupon_code", coupon_code: "SAVE20" }] }]);
        assert.deepEqual(templateSlots(of("location header")).map((x) => x.key), ["latitude", "longitude", "place", "address"]);
        assert.deepEqual(sent("location header", ["12.97", "77.59", "", ""]), [{ type: "header", parameters: [{ type: "location", location: { latitude: "12.97", longitude: "77.59" } }] }]);
        assert.ok("missing" in sendComponents(of("location header"), ["200", "77.59"]));
        assert.ok("missing" in sendComponents(of("coupon code"), [""]));
        assert.deepEqual(sent("passcode", ["123456"]).map((c) => c.type), ["body", "button"]);
        assert.equal(campaignBlockers(of("passcode")).length, 1);
        assert.deepEqual(campaignBlockers(of("coupon code")), []);
    });

    await test("a variable counts as one character of the message", () => {
        assert.equal(bodyLength("Hi {{1}} and {{first_name}}"), "Hi x and x".length);
    });

    await test("preview shows the parts the editor can't edit", () => {
        const of = (name: string) => buildPreviewFromTemplate(parseTemplateComponents(EXAMPLES.find((e) => e.name === name)!.components), []);
        assert.equal(of("location header").headerFormat, "LOCATION");
        assert.deepEqual(of("coupon code").buttons.map((b) => b.type), ["QUICK_REPLY", "COPY_CODE"]);
    });

    await test("preview and submission use the same button order", () => {
        const buttons: TemplateDraft["buttons"] = [{ type: "QUICK_REPLY", text: "Yes" }, { type: "URL", text: "Site", url: "https://a.co" }, { type: "QUICK_REPLY", text: "Stop" }];
        const sent = (buildComponents({ name: "sales_x", category: "MARKETING", language: "en", headerFormat: "NONE", body: "Hello there", samples: [], buttons }).at(-1) as any).buttons;
        assert.deepEqual(sent.map((b: any) => b.text), orderButtons(buttons).map((b) => b.text));
    });

    const good: TemplateDraft = { name: "sales_x", category: "UTILITY", language: "en", headerFormat: "NONE", body: "Hello, your meeting is confirmed for tomorrow.", samples: [], buttons: [] };
    const link = { type: "URL" as const, text: "Site", url: "https://a.co" };
    const call = { type: "PHONE_NUMBER" as const, text: "Call", phone_number: "+919876543210" };
    const code = { type: "COPY_CODE" as const, text: "Copy offer code", example: "SAVE20" };
    const voice = { type: "VOICE_CALL" as const, text: "Call us" };
    const flow = { type: "FLOW" as const, text: "Open form", flow_id: "123" };
    const offer: Partial<TemplateDraft> = { category: "MARKETING", kind: "LIMITED_TIME_OFFER", offerText: "20% off", buttons: [code] };
    const CASES: Record<RuleId, Partial<TemplateDraft>> = {
        name_required: { name: "" },
        name_format: { name: "Bad Name" },
        header_text_required: { headerFormat: "TEXT", headerText: "" },
        header_length: { headerFormat: "TEXT", headerText: "x".repeat(61) },
        header_one_variable: { headerFormat: "TEXT", headerText: "Hi {{1}} and {{2}}", headerSample: "a" },
        header_variable_format: { headerFormat: "TEXT", headerText: "Hi {{2}}", headerSample: "a" },
        header_sample_required: { headerFormat: "TEXT", headerText: "Hi {{1}}" },
        named_variable_format: { variableType: "NAMED", body: "Hello {{Name1}}, your meeting is confirmed for tomorrow.", samples: ["a"] },
        named_variable_once: { variableType: "NAMED", body: "Hello {{name}}, your meeting is confirmed for {{name}} tomorrow.", samples: ["a"] },
        button_text_api_length: { buttons: [{ type: "QUICK_REPLY", text: "x".repeat(26) }] },
        button_call_days: { buttons: [{ type: "VOICE_CALL", text: "Call", activeDays: 45 }] },
        buttons_copy_count: { buttons: [code, code] },
        buttons_voice_count: { buttons: [voice, voice] },
        buttons_flow_count: { buttons: [flow, flow] },
        button_url_variable: { buttons: [{ ...link, url: "https://a.co/{{1}}/more" }] },
        button_url_sample: { buttons: [{ ...link, url: "https://a.co/{{1}}" }] },
        button_code_required: { buttons: [{ ...code, example: "" }] },
        button_code_length: { buttons: [{ ...code, example: "x".repeat(21) }] },
        button_flow_id: { buttons: [{ ...flow, flow_id: "abc" }] },
        buttons_desktop: { buttons: [{ type: "QUICK_REPLY", text: "Yes" }, link] },
        offer_marketing_only: { ...offer, category: "UTILITY" },
        offer_text: { ...offer, offerText: "" },
        offer_header: { ...offer, headerFormat: "DOCUMENT", headerMediaHandle: "h" },
        offer_footer: { ...offer, footer: "Bye" },
        offer_body_length: { ...offer, body: "word ".repeat(130) },
        offer_code_length: { ...offer, buttons: [{ ...code, example: "x".repeat(16) }] },
        offer_buttons: { ...offer, buttons: [{ type: "QUICK_REPLY", text: "Yes" }] },
        call_permission_buttons: { kind: "CALL_PERMISSION", buttons: [link] },
        auth_button_text: { category: "AUTHENTICATION", auth: { ...DEFAULT_AUTH, buttonText: "x".repeat(26) } },
        auth_expiry: { category: "AUTHENTICATION", auth: { ...DEFAULT_AUTH, expiryMinutes: 91 } },
        auth_app: { category: "AUTHENTICATION", auth: { ...DEFAULT_AUTH, otpType: "ONE_TAP" } },
        auth_zero_tap_terms: { category: "AUTHENTICATION", auth: { ...DEFAULT_AUTH, otpType: "ZERO_TAP", packageName: "com.a.b", signatureHash: "abcdefghijk" } },
        ttl_range: { ttlSeconds: 5 },
        header_formatting: { headerFormat: "TEXT", headerText: "*Big* news" },
        header_emoji_or_break: { headerFormat: "TEXT", headerText: "News 🎉" },
        header_media_required: { headerFormat: "IMAGE" },
        body_required: { body: "" },
        body_length: { body: "word ".repeat(300) },
        variables_in_order: { body: "Hello {{2}}, your meeting is confirmed for tomorrow.", samples: ["a", "b"] },
        variables_at_edge: { body: "{{1}} your meeting is confirmed for tomorrow.", samples: ["a"] },
        variable_before_punctuation: { body: "Your meeting is confirmed for tomorrow with {{1}}.", samples: ["a"] },
        more_variables_than_words: { body: "Hi {{1}} {{2}} {{3}} ok", samples: ["a", "b", "c"] },
        few_words_per_variable: { body: "Hi {{1}}, see you at {{2}} soon", samples: ["a", "b"] },
        braces: { body: "Hello {{name, your meeting is confirmed." },
        blank_lines: { body: "Hello.\n\n\n\nYour meeting is confirmed." },
        duplicate: { existing: [{ name: "sales_other", body: good.body }] },
        sample_required: { body: "Hello {{1}}, your meeting is confirmed for tomorrow.", samples: [""] },
        sample_whitespace: { body: "Hello {{1}}, your meeting is confirmed for tomorrow.", samples: ["a\tb"] },
        footer_length: { footer: "x".repeat(61) },
        footer_variable: { footer: "From {{company}}" },
        buttons_total: { buttons: Array.from({ length: 11 }, () => ({ type: "QUICK_REPLY" as const, text: "Yes" })) },
        buttons_url_count: { buttons: [link, link, link] },
        buttons_phone_count: { buttons: [call, call] },
        button_text_required: { buttons: [{ type: "QUICK_REPLY", text: " " }] },
        button_text_length: { buttons: [{ type: "QUICK_REPLY", text: "x".repeat(41) }] },
        button_url_length: { buttons: [{ ...link, url: `https://a.co/${"x".repeat(2000)}` }] },
        button_url_format: { buttons: [{ ...link, url: "http://a.co" }] },
        button_phone_format: { buttons: [{ ...call, phone_number: "12" }] },
        category_promotional: { body: "Hello, get a discount on your next booking with us." },
        category_opt_out: { category: "MARKETING" },
    };
    await test("a plain template passes with no notes", () => assert.deepEqual(checkTemplate(good), []));
    for (const rule of Object.keys(RULES) as RuleId[]) {
        await test(`rule ${rule}`, () => {
            const hit = checkTemplate({ ...good, ...CASES[rule] }).find((i) => i.rule === rule);
            assert.ok(hit, "did not fire");
            assert.equal(hit.level, RULES[rule].level);
        });
    }
    await test("unconfirmed rules never block", () => {
        for (const [id, r] of Object.entries(RULES)) if (r.source === "unconfirmed") assert.notEqual(r.level, "error", id);
    });

    const item = (id: string, name: string, language: string, status: string) => ({ id, name, language, status, category: "MARKETING", components: [BODY(`Text in ${language} for the team.`)] });
    const account = [item("1", "sales_intro_v1", "hi", "PENDING"), item("2", "sales_intro_v1", "en", "APPROVED"), item("3", "sales_offer", "en", "APPROVED"), item("4", "sales_offer", "hi", "REJECTED"), item("5", "other_tool", "en", "APPROVED")];
    const urls: string[] = [];
    const realFetch = globalThis.fetch;

    await test("one name in two languages stays two templates", async () => {
        globalThis.fetch = (async (url: any) => {
            urls.push(String(url));
            return new Response(JSON.stringify({ data: account }), { status: 200 });
        }) as typeof fetch;
        const out = await fetchWabaTemplateStatuses({ wabaId: "w", accessToken: "t" });
        const got = Object.values(out.templates).filter((t) => t.status !== "MISSING").map((t) => `${t.name}|${t.language}|${t.status}|${t.meta_id}`);
        assert.deepEqual(got.sort(), ["sales_intro_v1|en|APPROVED|2", "sales_intro_v1|hi|PENDING|1", "sales_offer|en|APPROVED|3", "sales_offer|hi|REJECTED|4"]);
        assert.equal(out.templates.sales_intro_v1.language, "en", "the default template means its own language");
        assert.match(urls[0], /\/v27\.0\//, "one Graph API version");
    });

    await test("an account that refuses the extra fields is still read", async () => {
        globalThis.fetch = (async (url: any) =>
            String(url).includes("parameter_format")
                ? new Response(JSON.stringify({ error: { code: 100, message: "Tried accessing nonexisting field (sub_category)" } }), { status: 400 })
                : new Response(JSON.stringify({ data: account }), { status: 200 })) as typeof fetch;
        const out = await fetchWabaTemplateStatuses({ wabaId: "w", accessToken: "t" });
        assert.equal(out.templates["sales_offer|en"].status, "APPROVED");
    });

    const liveTemplate = (name: string) => {
        const e = EXAMPLES.find((x) => x.name === name)!;
        globalThis.fetch = (async () => new Response(JSON.stringify({ status: "APPROVED", category: e.category, components: e.components }), { status: 200 })) as typeof fetch;
        return readTemplateForEdit({ metaId: "1", token: "t" });
    };
    await test("an edit that would delete part of Meta's copy is refused", async () => {
        await assert.rejects(liveTemplate("carousel"), /has a carousel section/);
        assert.equal((await liveTemplate("image header")).status, "APPROVED");
    });
    await test("an edit is refused when Meta's copy can't be read", async () => {
        globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;
        await assert.rejects(readTemplateForEdit({ metaId: "1", token: "t" }), /wasn't changed/);
    });
    globalThis.fetch = realFetch;

    console.log(`${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}
main();
