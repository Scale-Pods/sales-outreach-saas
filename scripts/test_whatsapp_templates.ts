// Checks the template builder rules: {{ autofill, Meta's variable rules, preview, and the components sent to Meta.
// Run: npx tsx scripts/test_whatsapp_templates.ts
import { autofillVariable, checkTemplate, fillVariables, previewHtml, renumberVariables, type TemplateDraft } from "../lib/whatsapp/template-rules";
import { buildComponents } from "../lib/whatsapp/template-builder";
import { cleanValue, fieldKey, layoutHints, leadFacts, leadValue, parseParam, renderText } from "../lib/whatsapp/variables";
let pass = 0, fail = 0;
const ok = (c: boolean, n: string) => { c ? pass++ : (fail++, console.log("FAIL", n)); };
const base: TemplateDraft = { name: "sales_intro", category: "MARKETING", language: "en", headerFormat: "NONE", body: "", samples: [], footer: "Reply STOP to opt out", buttons: [] };
const errs = (p: Partial<TemplateDraft>) => checkTemplate({ ...base, ...p }).filter((i) => i.level === "error").map((i) => i.message);
const warns = (p: Partial<TemplateDraft>) => checkTemplate({ ...base, ...p }).filter((i) => i.level === "warning").map((i) => i.message);
const tips = (p: Partial<TemplateDraft>) => checkTemplate({ ...base, ...p }).filter((i) => i.level === "tip").map((i) => i.message);

// autofill
const a = autofillVariable("Hi {{", 5);
ok(!!a && a.text === "Hi {{1}}" && a.caret === 8, "first {{ becomes {{1}}");
const b2 = autofillVariable("Hi {{1}}, about {{", 18);
ok(!!b2 && b2.text === "Hi {{1}}, about {{2}}", "second {{ becomes {{2}}");
ok(autofillVariable("Hi {{1}}", 5) === null, "no change inside an existing variable");
ok(autofillVariable("Hi {", 4) === null, "single brace untouched");
ok(renumberVariables("A {{3}} b {{1}} c {{3}}").text === "A {{1}} b {{2}} c {{1}}", "renumber in order");

// the user's rejected template
ok(errs({ body: "Hi {{1}},\n{{2}}\n{{3}}", samples: ["Priya", "x", "y"] }).some((m) => /too many variables/.test(m)), "too many variables for length");
ok(errs({ body: "{{1}} hello there friend, how are you today", samples: ["Priya"] }).some((m) => /start or end/.test(m)), "variable at start");
ok(errs({ body: "Hello there friend, how are you today {{1}}", samples: ["Priya"] }).some((m) => /start or end/.test(m)), "variable at end");
ok(warns({ body: "Hello there friend, how are you today {{1}}.", samples: ["Priya"] }).some((m) => /ends right after/.test(m)), "variable then only a full stop: warning, not a block");
ok(errs({ body: "Hi {{1}}, see {{3}} for the rest of the details here.", samples: ["a", "b", "c"] }).some((m) => /Missing/.test(m)), "gap in numbering");
ok(errs({ body: "Hi {{1}}, thanks for your time today, talk soon.", samples: [""] }).some((m) => /sample for \{\{1\}\}/.test(m)), "sample required");
ok(errs({ body: "Hi {{1}}, thanks for your time today, talk soon.", samples: ["a\nb"] }).some((m) => /line breaks/.test(m)), "sample can't have newline");
const good = { body: "Hi {{1}}, I noticed {{2}} and thought this could help your team this quarter.\n\nReply anytime and we'll be happy to help.", samples: ["Priya", "your new Pune office"] };
ok(errs(good).length === 0, "inline template passes: " + errs(good).join(" | "));
// not Meta rules, so never flagged: a variable alone on a line, variables side by side
const userStyle = { body: "Hi {{1}}, {{2}}, {{3}}\nThanks for reading this note from our team, reply anytime and we'll be happy to help you out this week.", samples: ["a", "b", "c"] };
ok(errs(userStyle).length === 0 && warns(userStyle).length === 0, "the user's Hi {{1}}, {{2}}, {{3}} style passes: " + [...errs(userStyle), ...warns(userStyle)].join(" | "));
ok(errs({ body: "Hi {{1}},\n{{2}}\n{{3}}\nReply anytime.", samples: ["a", "b", "c"] }).length === 0 && warns({ body: "Hi {{1}},\n{{2}}\n{{3}}\nReply anytime.", samples: ["a", "b", "c"] }).some((m) => /too many variables/.test(m)), "short template: length warning only");
ok(errs({ body: "Hi {{1}} {{2}} {{3}} {{4}} ok", samples: ["a", "b", "c", "d"] }).some((m) => /more variables than words/.test(m)), "more variables than words is a block");
ok(errs({ body: "Hi {1}}, welcome to our {{1}} team update.", samples: ["a"] }).some((m) => /braces/.test(m)), "stray braces blocked");
ok(errs({ ...good, existing: [{ name: "sales_old", body: good.body, footer: base.footer }] }).some((m) => /already has this exact body/.test(m)), "duplicate of another template blocked");
ok(tips({ body: "Hi {{1}}, get 20% off our demo this week, it's a limited time deal.", samples: ["a"], category: "UTILITY" }).some((m) => /marketing/.test(m)), "utility promo is a tip");
ok(tips({ ...good, footer: "" }).some((m) => /opt out/.test(m)) && warns({ ...good, footer: "" }).length === 0, "marketing opt-out is a tip, not a warning");

// header, footer, buttons
ok(errs({ ...good, headerFormat: "IMAGE" }).some((m) => /Upload a sample image/.test(m)), "media header needs upload");
ok(errs({ ...good, headerFormat: "TEXT", headerText: "Hi {{1}}" }).some((m) => /sample for the header/.test(m)), "a header variable needs a sample");
ok(errs({ ...good, buttons: [{ type: "URL", text: "Site", url: "http://x.com" }] }).some((m) => /https/.test(m)), "url needs https");
ok(errs({ ...good, buttons: [{ type: "PHONE_NUMBER", text: "Call", phone_number: "+919876543210" }, { type: "PHONE_NUMBER", text: "Call 2", phone_number: "+919876543211" }] }).some((m) => /Only 1 call/.test(m)), "one call button");

// preview
ok(previewHtml("*Hi* <b>") === "<strong>Hi</strong> &lt;b&gt;", "preview bold + escaped");
ok(previewHtml(fillVariables("Hi {{1}}, {{2}}", ["<x>"])) === "Hi &lt;x&gt;, {{2}}", "fill then escape");

// components
const c = buildComponents({ ...base, ...good, headerFormat: "IMAGE", headerMediaHandle: "4::abc", buttons: [{ type: "URL", text: "Site", url: "https://scalepods.co" }, { type: "QUICK_REPLY", text: "Stop" }] });
ok((c[0] as any).type === "HEADER" && (c[0] as any).example.header_handle[0] === "4::abc", "image header handle");
ok(JSON.stringify((c[1] as any).example.body_text) === JSON.stringify([["Priya", "your new Pune office"]]), "body samples");
ok((c[2] as any).type === "FOOTER", "footer");
ok((c[3] as any).buttons.map((x: any) => x.type).join() === "URL,QUICK_REPLY", "buttons keep their order when quick replies are already together");
const split = buildComponents({ ...base, ...good, buttons: [{ type: "QUICK_REPLY", text: "Yes" }, { type: "URL", text: "Site", url: "https://scalepods.co" }, { type: "QUICK_REPLY", text: "Stop" }] });
ok((split.at(-1) as any).buttons.map((x: any) => x.type).join() === "QUICK_REPLY,QUICK_REPLY,URL", "split quick replies are grouped, as Meta requires");

// per-lead values
const lead = { first_name: "Asha", company: "Northline", custom_fields: { "Pain Point": "slow follow-ups", industry: "SaaS", phone: "+91999" } };
ok(parseParam("ai: why we fit").kind === "ai" && (parseParam("ai: why we fit") as any).instruction === "why we fit", "ai param parsed");
ok(parseParam("{{company}}").kind === "text", "text param parsed");
ok(leadValue(lead, "pain_point") === "slow follow-ups" && leadValue(lead, "Pain Point") === "slow follow-ups", "upload column by either name");
ok(renderText("{{first_name}} at {{company}} ({{industry}})", lead) === "Asha at Northline (SaaS)", "fields and columns in fixed text");
ok(fieldKey("custom_fields.Pain Point") === "pain_point", "field key normalised");
ok(cleanValue("- First point\n- Second\twith  gaps") === "First point Second with gaps", "AI bullets and line breaks flattened");
ok(cleanValue('"Quoted line."') === "Quoted line.", "quotes stripped");
ok(!("phone" in leadFacts(lead)) && leadFacts(lead).industry === "SaaS", "the AI never sees the phone number");
ok(layoutHints("Hi {{1}},\n{{2}}\nThanks", ["{{first_name}}", "ai:why"]).length === 1, "AI value alone on a line gets a hint");
ok(layoutHints("Hi {{1}}, I noticed {{2}} and wanted to reach out.", ["{{first_name}}", "ai:why"]).length === 0, "inline AI value has no hint");
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
