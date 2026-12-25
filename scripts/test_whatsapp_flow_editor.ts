// The campaign flow editor's logic: the day sequence, matching variables to columns, AI values written
// from a person's example, and that every panel renders. No AI, Meta or database is called.
// Run: npx tsx scripts/test_whatsapp_flow_editor.ts
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dayOf, gapToIndex, insertStep, moveStep, removeStep, waitText, type FlowStep } from "../lib/whatsapp/flow";
import { dataColumns, leadOutcome, stepCoverage, suggestColumn } from "../lib/whatsapp/campaign-data";
import { aiParam, checkMissingVariableCoverage, encodeParamWithEmpty, exampleTags, fillExample, parseParamWithEmpty, resolveParamValue } from "../lib/whatsapp/variables";
import { factProblem, fitToTemplate, repeatedSentence } from "../lib/whatsapp/ai-variables";
import { rowSlots } from "../lib/whatsapp/meta-template";
import { parseTemplateComponents } from "../lib/whatsapp/template-components";
import { FlowCanvas, templateTitle } from "../components/whatsapp/flow-canvas";
import { MessageCanvas } from "../components/whatsapp/message-canvas";
import { StepInspector, chipFor } from "../components/whatsapp/step-inspector";
import { LeadMappingEditor } from "../components/whatsapp/lead-mapping";
import { WhatsAppAnalytics } from "../components/whatsapp/analytics";
import { guessMapping } from "../lib/leads/lead-rows";
import { CampaignRules } from "../components/whatsapp/campaign-rules";
import { LeadUpload } from "../components/whatsapp/lead-upload";
import { CampaignEditor, DEFAULT_AI } from "../components/whatsapp/campaign-editor";
import { LeadsTab } from "../components/whatsapp/campaign-leads";

(globalThis as any).React = React;
let pass = 0;
let fail = 0;
const ok = (c: unknown, name: string) => (c ? pass++ : (fail++, console.log("FAIL:", name)));
const same = (got: unknown, want: unknown, name: string) => ok(JSON.stringify(got) === JSON.stringify(want), `${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

/* 1. the sequence */
const step = (template: string, d = 0, h = 0): FlowStep => ({ template, language: "en", params: [template], delay_days: d, delay_hours: h });
const seq = [step("a"), step("b", 2), step("c", 3, 12)];
const brief = (s: FlowStep[]) => s.map((x) => `${x.template}+${x.delay_days}d${x.delay_hours}h`).join(" ");
same([0, 1, 2].map((i) => dayOf(seq, i)), [1, 3, 6], "days count from the first message");
same(brief(moveStep(seq, 2, 0)), "c+0d0h a+2d0h b+3d12h", "moving a message leaves the days as they were");
same(moveStep(seq, 2, 0)[0].params, ["c"], "and takes its variables along");
same([moveStep(seq, 1, 1), moveStep(seq, 0, 9)], [seq, seq], "a move to nowhere changes nothing");
const x = { template: "x", language: "en", params: [] };
same(brief(insertStep(seq, 1, x)), "a+0d0h x+2d0h b+2d0h c+3d12h", "a new message between two");
same(brief(insertStep(seq, 0, x)), "x+0d0h a+2d0h b+2d0h c+3d12h", "a new first message goes out at once, the old first one waits");
same(brief(removeStep(seq, 0)), "b+0d0h c+3d12h", "removing the first makes the next one first");
same(removeStep([seq[0]], 0).length, 1, "the last message stays");
same(insertStep(Array(10).fill(seq[0]), 3, x).length, 10, "no more than 10 steps");
same([gapToIndex(0, 0), gapToIndex(0, 1), gapToIndex(0, 2), gapToIndex(2, 0)], [0, 0, 1, 0], "where a drop between two messages lands");
same([waitText(seq[1]), waitText(seq[2]), waitText(seq[0]), waitText(step("", 1, 1))], ["2 days", "3 days 12 hours", "Right away", "1 day 1 hour"], "waits in words");

/* 2. variables find their column */
const leads = [
    { id: "1", first_name: "Priya", last_name: "Nair", company: "Acme", phone_e164: "+919876543210", custom_variables: { invoice_amount: "₹1,50,000", invoice_id: "INV-204", due_date: "31 Dec 2026", plan: "Pro", phone_2: "+919876543211" } },
    { id: "2", first_name: "Ravi", last_name: "", company: "", phone_e164: "+919876543212", custom_variables: { invoice_id: "INV-205", due_date: "2 Jan 2027", plan: "Basic" } },
] as any[];
const cols = dataColumns(leads, { due_date: "Due date" });
ok(!cols.some((c) => c.key === "phone_2"), "backup numbers aren't offered for the message");
const numbered = "Hi {{1}}, your invoice {{2}} is still open. The amount due is {{3}} and your {{4}} plan renews soon. {{5}}";
const slots = rowSlots({ body_text: numbered });
const taken: string[] = [];
same(
    slots.map((s) => {
        const c = suggestColumn(s, numbered, cols, taken);
        if (c) taken.push(c.key);
        return c?.key ?? null;
    }),
    ["first_name", "invoice_id", "invoice_amount", "plan", null],
    "a numbered template is matched from its words, and an unclear variable is left to choose",
);
const namedBody = "Dear {{customer_name}}, {{company}} owes {{amount}} since {{due_date}}";
same(["customer_name", "company", "amount", "due_date", "coupon"].map((name) => suggestColumn({ name, kind: "body", label: name }, namedBody, cols)?.key ?? null), ["first_name", "company", "invoice_amount", "due_date", null], "named variables match by name");
same(suggestColumn({ name: "1", kind: "url", label: "link" }, "", cols), null, "links are never guessed");
same(suggestColumn({ name: "1", kind: "body", label: "{{1}}" }, "Hi {{1}}", dataColumns([{ first_name: "" }])), null, "a column nobody has filled isn't offered");

same(suggestColumn({ name: "2", kind: "body", label: "{{2}}" }, "Your invoice is due on {{2}}", cols)?.key, "due_date", "a date is matched where the text asks for one");
same(suggestColumn({ name: "2", kind: "body", label: "{{2}}" }, "Your payment of {{2}} is pending", cols), null, "and nothing where the words don't say");

/* 3. AI values from an example */
const example = "You have an overdue of {invoice_amount} on our report {invoice_id}, due since {due_date}";
const ai = encodeParamWithEmpty(aiParam("be polite", example), { mode: "skip" });
same(parseParamWithEmpty(ai), { source: { kind: "ai", instruction: "be polite", example }, onEmpty: { mode: "skip" } }, "the example is kept with the variable");
same(parseParamWithEmpty("ai:one line about them|skip").source, { kind: "ai", instruction: "one line about them" }, "AI variables saved before still read the same");
same(exampleTags(`${example} {{plan}}`), ["invoice_amount", "invoice_id", "due_date", "plan"], "columns in an example, in either kind of brackets");
same(fillExample(example, leads[0]).text, "You have an overdue of ₹1,50,000 on our report INV-204, due since 31 Dec 2026", "the example with a lead's own details");
const [o1, o2] = leads.map((l) => leadOutcome([ai], l));
ok(o1.sends && o1.cells[0].state === "ai" && /INV-204/.test(o1.cells[0].value), "a lead with every detail gets an AI line");
ok(!o2.sends && /no invoice amount/.test(o2.reason || ""), `a lead without the amount is skipped, never sent a gap (${o2.reason})`);
const withText = encodeParamWithEmpty(aiParam("", example), { mode: "default", value: "Invoice {invoice_id} is open" });
same(resolveParamValue(withText, leads[1]), { ok: true, value: "Invoice INV-205 is open", usedDefault: true }, "or gets the other text, with its own details");
same(stepCoverage([ai], leads).skipped, 1, "the counts know who is skipped");
ok(/no invoice amount/.test(checkMissingVariableCoverage([{ step_order: 1, whatsapp_params: [aiParam("", example)] }], [leads[1]]).blocking[0] || ""), "Start stops when nobody has a detail the example needs");
const facts = fillExample(example, leads[0]).facts;
const src = [fillExample(example, leads[0]).text];
same(factProblem("Your report INV-204 has ₹1,50,000 pending since 31 Dec 2026", facts, src), null, "a reworded line with the right details passes");
const pair = [{ tag: "invoice_date", value: "1 Dec 2026" }, { tag: "due_date", value: "31 Dec 2026" }];
const said = ["Invoiced on 1 Dec 2026, due 31 Dec 2026"];
same(factProblem("Your invoice from 1 Dec 2026 was due on 31 Dec 2026", pair, said), null, "two dates in the same order pass");
ok(/swapped two dates/.test(factProblem("Your invoice from 31 Dec 2026 was due on 1 Dec 2026", pair, said) || ""), "two dates the wrong way round are caught");
ok(/500/.test(factProblem("You owe ₹1500", [{ tag: "amount", value: "500" }], ["500 1500"]) || ""), "500 inside 1500 isn't the amount");
ok(/number 3/.test(factProblem("Your 3 reports are ready", [], ["reports"]) || ""), "a single made-up digit is caught, with or without an example");
same(factProblem("Your report INV-204 has ₹150,000 pending since 31 Dec 2026", facts, src), null, "commas may move");
ok(/₹1,50,000/.test(factProblem("Your report INV-204 has ₹1,05,000 pending since 31 Dec 2026", facts, src) || ""), "a changed amount is caught");
ok(/2 percent|number 12/.test(factProblem("Your report INV-204 has ₹1,50,000 pending since 31 Dec 2026, with 12% interest", facts, src) || ""), "an invented number is caught");
ok(/INV-204/.test(factProblem("You owe ₹1,50,000 since 31 Dec 2026", facts, src) || ""), "a dropped id is caught");

const followUp = "Hi {{1}}, just following up from {{2}}. Happy to share a short example of how this works for companies like yours. Interested? Reply STOP to opt out.";
const at = followUp.replace("{{1}}", "Priya").replace("{{2}}", "[[WRITE THIS]]");
same(fitToTemplate("from the ScalePods team about replies at Acme.", at), "the ScalePods team about replies at Acme", "a word the template has just said and its full stop aren't sent twice");
same(fitToTemplate("Hi Priya, just following up from the ScalePods team", at), "the ScalePods team", "a line that starts the message again keeps only its own words");
same(fitToTemplate("the ScalePods team. Happy to share a short example of how this works", at), "the ScalePods team", "a line that runs on into the template's words stops before them");
same(fitToTemplate("the ScalePods team, who help Acme Pvt. Ltd.", at), "the ScalePods team, who help Acme Pvt. Ltd", "one full stop at the end");
same(fitToTemplate("Priya, your invoice INV-204 is open", "Hi Priya, [[WRITE THIS]]\nThanks"), "your invoice INV-204 is open", "the greeting's name isn't said twice");
same(fitToTemplate("Acme owes ₹500.", "A note for Acme. [[WRITE THIS]]\nThanks"), "Acme owes ₹500.", "a new sentence may start with the last word of the one before");
same(fitToTemplate("your balance is pending on", "Hi Priya, [[WRITE THIS]] on our report"), "your balance is pending", "a word the template says next isn't sent twice");
same(repeatedSentence("our team. Happy to share a two-minute demo. Interested? Reply STOP to opt out.", followUp), 1, "a sentence that says the template's offer again is found");
same(repeatedSentence("our team. Interested?", followUp), 1, "so is a short one");
same(repeatedSentence("our team, about more replies at Acme. We can show you a two minute demo", followUp), -1, "a sentence of its own is fine");
same(repeatedSentence("our team. Reply STOP to opt out.", followUp, "our team. Reply STOP to opt out."), -1, "words of the person's own example stay");
ok(/earlier chat/.test(factProblem("our chat with your team about replies", [], ["Hi, following up from us"]) || ""), "an earlier chat that never happened is caught");
same(factProblem("as we discussed, the report is ready", [], ["Mention what we agreed as we discussed"]), null, "unless the person said so");
same(factProblem("see how our chat platform helps", [], [""]), null, "a product called chat is not an earlier chat");
const bare = leadOutcome([aiParam("")], leads[0]);
ok(!bare.sends && bare.cells[0].state === "unset" && /hasn't been told/.test(bare.reason || ""), "an AI variable with nothing to write from doesn't read as ready");
ok(leadOutcome([aiParam("mention their city")], leads[0]).sends, "an instruction alone is enough");

/* 4. the pages render */
const tpl = { name: "sales_payment_reminder", language: "en", status: "APPROVED", category: "UTILITY", body_text: numbered, components: [{ type: "HEADER", format: "TEXT", text: "Payment" }, { type: "BODY", text: numbered }, { type: "FOOTER", text: "ScalePods" }, { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Paid" }] }] } as any;
const params = ["{{first_name}}|skip", "{{invoice_id}}|skip", ai, "", "Thanks"];
const es = [{ uid: "s1", template: tpl.name, language: "en", params, delay_days: 0, delay_hours: 0 }, { uid: "s2", template: "", language: "en", params: [], delay_days: 2, delay_hours: 0 }];
const cov = stepCoverage(params, leads).params;
same(parseParamWithEmpty(encodeParamWithEmpty("{{plan}}", { mode: "default", value: "" })).onEmpty, { mode: "default", value: "" }, "Use other text stays chosen before its text is typed");
ok(checkMissingVariableCoverage([{ step_order: 1, whatsapp_params: ["{{nothing}}|default:"] }], leads).blocking.length === 1, "an other text with no words doesn't let a campaign start");
same(params.map((p, i) => chipFor(p, cols, cov[i]).state), ["set", "set", "gaps", "empty", "set"], "each variable shows whether it's ready");
same(templateTitle(tpl.name), "Payment reminder", "template names read like words");
const noop = () => undefined;
const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const flow = render(
    React.createElement(FlowCanvas, { steps: es, views: [{ sends: 1, skips: 1, total: 2, text: "Hi Priya", problem: null }, { sends: 0, skips: 0, total: 2, text: "", problem: "Choose a template" }], templates: [tpl], selected: "s1", onSelect: noop, locked: false, start: { title: "2 leads", detail: "Your upload", warn: false }, rules: { title: "10:00 to 19:00", detail: "Mon to Fri" }, end: "Ends here", onInsert: noop, onReplace: noop, onMove: () => true, onDuplicate: noop, onRemove: noop, onWait: noop }),
);
ok(/Day 1 · Step 1/.test(flow) && /Day 3 · Step 2/.test(flow) && /Payment reminder/.test(flow) && /1 skipped/.test(flow), "the flow shows days, messages and who gets them");
ok((flow.match(/draggable="true"/g) || []).length === 3, "both messages and the template can be dragged");
const lockedFlow = render(React.createElement(FlowCanvas, { steps: es, views: [], templates: [tpl], selected: "start", onSelect: noop, locked: true, start: { title: "", detail: "", warn: false }, rules: { title: "", detail: "" }, end: "", onInsert: noop, onReplace: noop, onMove: () => true, onDuplicate: noop, onRemove: noop, onWait: noop }));
ok(!/draggable="true"/.test(lockedFlow) && !/Remove step/.test(lockedFlow), "a running campaign can't be dragged or changed");
const canvas = render(React.createElement(MessageCanvas, { parsed: parseTemplateComponents(tpl.components, { body_text: tpl.body_text }), slots: rowSlots(tpl), chips: params.map((p, i) => chipFor(p, cols, cov[i])), active: 0, onPick: noop }));
ok(/First name/.test(canvas) && /AI writes it/.test(canvas) && !/\{\{1\}\}(?!:)/.test(canvas.replace(/aria-label="[^"]*"/g, "")), "variables show as chips inside the message");
const panel = render(React.createElement(StepInspector, { step: { ...es[0], params: [ai, ...params.slice(1)] }, day: 1, index: 0, tpl, slots: rowSlots(tpl), templates: [tpl], cols, coverage: cov, leads, leadAt: 0, onLead: noop, onlySkipped: false, whenFor: () => null, onOnlySkipped: noop, ai: DEFAULT_AI, locked: false, onTemplate: noop, onParam: noop, onKnowledge: noop, onUpload: noop }));
ok(/Your example/.test(panel) && /With Priya Nair/.test(panel) && /₹1,50,000/.test(panel) && /Preview for a real lead/.test(panel), "the panel shows the example with a real lead's details");
ok(/Drop your sheet here/.test(render(React.createElement(LeadUpload, { timezone: "Asia/Kolkata", joins: true, onDone: noop }))), "the upload renders");
const draft = { name: "Test", timezone: "Asia/Kolkata", send_days: ["mon", "tue", "wed"], send_window_start: "10:00", send_window_end: "19:00", schedule: { lead_time: true, countries: {} }, stop_on_reply: true, steps: es.map(({ uid: _u, ...s }) => s) };
const rulesHtml = render(React.createElement(CampaignRules, { d: { ...draft, steps: es, ai: DEFAULT_AI }, numbers: [], countries: [{ country: "IN", count: 2 }, { country: "AE", count: 1 }, { country: null, count: 1 }], locked: false, onChange: noop }));
ok(/India/.test(rulesHtml) && /2 leads/.test(rulesHtml) && /10 AM to 6 PM, Mon to Wed/.test(rulesHtml.replace(/<[^>]+>/g, "")) , "the sending panel shows each country's hours");
ok(/1 lead has no known country/.test(rulesHtml.replace(/&#x27;/g, "'")), "and who has no country");
const mapHeaders = ["employeeName", "Mobile", "Alt Mobile", "Amount", "Due"];
const mapRows = [["Asha Rao", "9876543210", "9876543211", "500", "31 Dec 2026"]];
const mapHtml = render(React.createElement(LeadMappingEditor, { headers: mapHeaders, rows: mapRows, map: { ...guessMapping(mapHeaders, mapRows, { whatsapp: true }), Amount: "custom" }, names: { Amount: "Invoice amount" }, disabled: false, onChange: noop })).replace(/<[^>]+>/g, " ");
ok(/Country/.test(mapHtml) && /Time zone/.test(mapHtml) && !/Column for Country/.test(mapHtml) && !/Show \d+ more/.test(mapHtml), "optional fields without a column are places to drop on, always in view");
ok(guessMapping(["Mobile", "Nation"], [["9876543210", "India"]], { whatsapp: true }).Nation === "country", "Nation is read as the country");
ok(/WhatsApp number 1/.test(mapHtml) && /WhatsApp number 3/.test(mapHtml) && /9876543211/.test(mapHtml) && /Not imported/.test(mapHtml) && /1 of 10/.test(mapHtml) && /Add another custom field/.test(mapHtml), "the mapping page shows the fields, what fills them and what is left out");
ok(/Loading analytics|WhatsApp analytics/.test(render(React.createElement(WhatsAppAnalytics))), "the analytics page renders");
ok(/What the AI knows/.test(render(React.createElement(CampaignRules, { d: { ...draft, steps: es, ai: DEFAULT_AI }, numbers: [], countries: [{ country: "IN", count: 2 }, { country: "US", count: 1 }, { country: null, count: 1 }], locked: false, onChange: noop }))), "the sending panel renders with the AI's knowledge");
const page = render(React.createElement(CampaignEditor, { draft, templates: [tpl], onClose: noop, onSaved: noop }));
ok(/Create campaign/.test(page) && /Mon to Wed/.test(page) && /Templates/.test(page), "the whole editor renders");
ok(/What each lead gets/.test(render(React.createElement(LeadsTab, { audience: "all", audienceOptions: [{ value: "all", label: "All" }], onAudience: noop, sample: { scope: "workspace", total: 2, leads, labels: {} }, cols, steps: es, labels: ["{{1}}"], stepIdx: 0, onStep: noop, canAdd: true, adding: false, onAdd: noop, onLabelsSaved: noop, uploading: false, onUploading: noop, onUploaded: noop, timezone: "Asia/Kolkata", saved: true, running: false } as any))), "the leads page renders");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
