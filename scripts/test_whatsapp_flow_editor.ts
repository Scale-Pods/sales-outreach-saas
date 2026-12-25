// The campaign flow editor's logic: the day sequence, matching variables to columns, AI values written
// from a person's example, and that every panel renders. No AI, Meta or database is called.
// Run: npx tsx scripts/test_whatsapp_flow_editor.ts
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dayOf, gapToIndex, insertStep, moveStep, placeText, removeStep, waitText, type FlowStep } from "../lib/whatsapp/flow";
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
import { StepTimingEditor } from "../components/whatsapp/step-timing";
import { dateState, extraFacts, firstSendText, hoursText, stepWhen } from "../components/whatsapp/schedule-text";
import { hoursFor, inHours, meet, nextAllowed, type Hours } from "../lib/whatsapp/country-hours";
import { NATURAL, forecast, gapAfter, paceText, roundText, turn, windowMinutes, type Limit, type Pace } from "../lib/whatsapp/pacing";
import { endMoment, sendingDayStart, startMoment } from "../lib/whatsapp/timing";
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
    React.createElement(FlowCanvas, { steps: es, views: [{ sends: 1, skips: 1, total: 2, text: "Hi Priya", problem: null }, { sends: 0, skips: 0, total: 2, text: "", problem: "Choose a template" }], templates: [tpl], selected: "s1", onSelect: noop, locked: false, start: { title: "2 leads", detail: "Your upload", warn: false }, rules: { title: "10:00 to 19:00", detail: "Mon to Fri" }, end: "Ends here", zone: "Asia/Kolkata", onInsert: noop, onReplace: noop, onMove: () => true, onDuplicate: noop, onRemove: noop, onWait: noop }),
);
ok(/Day 1 · Step 1/.test(flow) && /Day 3 · Step 2/.test(flow) && /Payment reminder/.test(flow) && /1 skipped/.test(flow), "the flow shows days, messages and who gets them");
ok((flow.match(/draggable="true"/g) || []).length === 3, "both messages and the template can be dragged");
const lockedFlow = render(React.createElement(FlowCanvas, { steps: es, views: [], templates: [tpl], selected: "start", onSelect: noop, locked: true, start: { title: "", detail: "", warn: false }, rules: { title: "", detail: "" }, end: "", zone: "Asia/Kolkata", onInsert: noop, onReplace: noop, onMove: () => true, onDuplicate: noop, onRemove: noop, onWait: noop }));
ok(!/draggable="true"/.test(lockedFlow) && !/Remove step/.test(lockedFlow), "a running campaign can't be dragged or changed");
const canvas = render(React.createElement(MessageCanvas, { parsed: parseTemplateComponents(tpl.components, { body_text: tpl.body_text }), slots: rowSlots(tpl), chips: params.map((p, i) => chipFor(p, cols, cov[i])), active: 0, onPick: noop }));
ok(/First name/.test(canvas) && /AI writes it/.test(canvas) && !/\{\{1\}\}(?!:)/.test(canvas.replace(/aria-label="[^"]*"/g, "")), "variables show as chips inside the message");
const panel = render(React.createElement(StepInspector, { step: { ...es[0], params: [ai, ...params.slice(1)] }, place: "Day 1", index: 0, tpl, slots: rowSlots(tpl), templates: [tpl], cols, coverage: cov, leads, leadAt: 0, onLead: noop, onlySkipped: false, whenFor: () => null, onOnlySkipped: noop, ai: DEFAULT_AI, locked: false, onTemplate: noop, onParam: noop, onKnowledge: noop, onUpload: noop }));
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

/* 5. when it may send: hours through the night, dates, waits and limits */
const when = (iso: string) => new Date(iso);
const night: Hours = { start: "22:00", end: "05:00", days: ["mon"] };
const IST = ["Asia/Kolkata"];
same([inHours(night, IST, when("2026-12-28T17:00:00Z")), inHours(night, IST, when("2026-12-28T22:00:00Z")), inHours(night, IST, when("2026-12-28T00:00:00Z")), inHours(night, IST, when("2026-12-29T17:00:00Z"))], [true, true, false, false], "Monday 10 PM to 5 AM is Monday evening and Tuesday morning, nothing else");
same(nextAllowed(night, IST, when("2026-12-28T23:30:00Z"))?.toISOString(), "2027-01-04T16:30:00.000Z", "after 5 AM it waits for the next Monday 10 PM");
same(hoursText(night), "10 PM to 5 AM the next day, Mon", "and reads that way");
same(hoursFor({ lead_time: true, countries: {} }, { send_days: ["fri"], send_window_start: "22:00", send_window_end: "12:00" }, "US").days, ["sat"], "a country's own limits keep the longer piece, on the day it falls");
same(meet({ ...night, days: ["fri"] }, { start: "01:00", end: "03:00", days: ["sat"] }), true, "Friday night reaches Saturday morning");
same(meet({ start: "10:00", end: "18:00", days: ["mon"] }, { start: "10:00", end: "18:00", days: ["tue"] }), false, "hours on other days never meet");
const nyNight = { start: "22:00", end: "17:00" }; // "from 10 PM to 5 PM"
same(startMoment("2026-12-27", "Asia/Kolkata", nyNight).toISOString(), "2026-12-27T16:30:00.000Z", "the 27th from 10 PM starts on the 27th at 10 PM");
same(endMoment("2026-12-27", "Asia/Kolkata", nyNight).toISOString(), "2026-12-28T11:30:00.000Z", "and its last hours end the next day");
same(sendingDayStart("Asia/Kolkata", nyNight, when("2026-12-28T05:00:00Z")).toISOString(), "2026-12-27T16:30:00.000Z", "a day's limit covers the night and the morning after");
same(sendingDayStart("America/New_York", { start: "09:00", end: "17:00" }, when("2026-12-28T15:00:00Z")).toISOString(), "2026-12-28T05:00:00.000Z", "and else runs from midnight");
const gaps = Array.from({ length: 2000 }, (_, i) => gapAfter({ mode: "random", min: 2, max: 6 }, null, 540, `c|${i}`));
ok(Math.min(...gaps) >= 2 && Math.max(...gaps) <= 6 && Math.abs(gaps.reduce((a, b) => a + b) / 2000 - 4) < 0.15 && new Set(gaps.map((g) => g.toFixed(2))).size > 200, "natural waits stay in their range and really differ");
same(gapAfter({ mode: "random", min: 2, max: 6 }, null, 540, "x"), gapAfter({ mode: "random", min: 2, max: 6 }, null, 540, "x"), "a wait doesn't change while it runs");
const day9 = { start: "10:00", end: "19:00" };
/** a day of the once-a-minute runs, all of them succeeding */
const simulate = (pace: Pace, limit: Limit | null, hours = day9) => {
    let last: string | null = null;
    let sent = 0;
    const t0 = Date.parse("2026-12-28T04:30:00Z");
    for (let m = 0; m < windowMinutes(hours); m++) {
        const now = new Date(t0 + m * 60_000 + ((m * 7919) % 5000));
        const n = Math.min(turn({ pace, limit, window: windowMinutes(hours), last, campaignId: "c", now }), limit ? limit.max - sent : 1000);
        if (n > 0) (sent += n), (last = now.toISOString());
    }
    return sent;
};
const cap50: Limit = { max: 50, per: "day", count: "sent" };
for (const [pace, limit, name] of [[NATURAL, null, "natural"], [{ mode: "fixed", every: 5 }, null, "steady"], [{ mode: "random", min: 5, max: 15 }, null, "a longer natural wait"], [{ mode: "fixed", every: 1 }, cap50, "a limit under the pace"]] as [Pace, Limit | null, string][]) {
    const f = forecast(pace, limit, day9).perDay!;
    const real = simulate(pace, limit);
    ok(Math.abs(real - f) <= Math.max(3, f * 0.12), `the panel's number a day is what goes out (${name}): said ${f}, sent ${real}`);
}
for (const max of [20, 50, 200, 900]) {
    const real = simulate({ mode: "spread" }, { max, per: "day", count: "sent" });
    ok(real >= max * 0.85 && real <= max, `${max} spread out over the day: ${real}`);
}
same(forecast({ mode: "fixed", every: 30 }, cap50, day9), { perDay: 18, every: 30, limitUnreached: true }, "a limit the wait never reaches is said");
same([roundText(18, forecast({ mode: "fixed", every: 30 }, null, day9)), roundText(40, forecast({ mode: "fixed", every: 30 }, null, day9)), roundText(5, forecast({ mode: "fast" }, null, day9)), roundText(9000, forecast({ mode: "fast" }, null, day9))], ["9 hours", "3 sending days", "a few minutes", null], "how long until everyone has one");
same([paceText(undefined, null, day9), paceText(NATURAL, null, day9), paceText({ mode: "fixed", every: 1 }, null, day9), paceText({ mode: "spread" }, cap50, day9), paceText({ mode: "spread" }, { max: 1080, per: "day", count: "sent" }, day9)], ["No wait between messages", "Every 1 to 3 minutes", "Every minute", "About every 11 minutes", "About 2 a minute"], "waits in plain words");
const dated: FlowStep[] = [step("a"), { ...step("b"), schedule_mode: "exact", exact_send_at: "2026-12-31T04:30:00.000Z" }, step("c", 2)];
same([0, 1, 2].map((i) => placeText(dated, i, "Asia/Kolkata")), ["Day 1", "Thu 31 Dec", "Sat 2 Jan"], "steps after a date show dates");
same([stepWhen(dated[1], "Asia/Kolkata"), stepWhen({ schedule_mode: "window", delay_days: 1, allowed_days: ["tue", "thu"], window_start: "10:00", window_end: "13:00" }, "Asia/Kolkata"), stepWhen(step("x", 2), "UTC")], ["On Thu 31 Dec, 10 AM", "After 1 day, 10 AM to 1 PM, Tue, Thu", "After 2 days"], "and say when they go out");
same(moveStep(dated, 0, 1).map((s) => [s.template, s.schedule_mode ?? "wait"].join()), ["b,wait", "a,exact", "c,wait"], "a date belongs to its place, not to the message");
same(insertStep(dated, 2, dated[1])[2].exact_send_at ?? null, null, "a copied message doesn't copy the date");
same(removeStep(dated, 0)[0].schedule_mode ?? null, null, "the first message never waits for a date");
const sends = { timezone: "Asia/Kolkata", send_days: ["mon"], send_window_start: "22:00", send_window_end: "17:00", schedule: { lead_time: false, countries: {}, start_date: "2026-12-27", limit: cap50, pace: NATURAL } };
same(firstSendText(sends, when("2026-12-25T06:00:00Z")), "Mon 28 Dec, 10 PM", "the first message waits for the first sending day");
same(extraFacts(sends), ["From Sun 27 Dec", "Every 1 to 3 minutes", "Up to 50 sent a day"], "the list says what is set");
same([dateState(sends, when("2026-12-25T06:00:00Z")), dateState({ ...sends, schedule: { ...sends.schedule, start_date: null, end_date: "2026-12-27" } }, when("2026-12-28T11:31:00Z")), dateState(sends, when("2026-12-28T06:00:00Z"))], ["Starts Sun 27 Dec", "Ended Sun 27 Dec", null], "and whether it waits or is over");
const full = render(React.createElement(CampaignRules, { d: { ...draft, send_window_start: "22:00", send_window_end: "05:00", steps: es, ai: DEFAULT_AI, schedule: { ...draft.schedule, start_date: "2030-12-27", pace: { mode: "random", min: 2, max: 7 }, limit: { max: 40, per: "day", count: "delivered" } } }, numbers: [], countries: [], people: 120, locked: false, onChange: noop })).replace(/&#x27;/g, "'");
const words = full.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
ok(/Fri 27 Dec, 10 PM|Mon 30 Dec, 10 PM/.test(words) && /10 PM to 5 AM the next day/.test(words) && /Every 2 to 7 minutes/.test(words) && /Up to 40 a day/.test(words) && /All 120 leads get the first message in about 3 sending days/.test(words), `the panel sums it up: ${words.slice(0, 330)}`);
ok(/aria-label="Time zone"/.test(full) && !/type="time"/.test(full) && /Shortest wait in minutes/.test(full) && !/Wait in minutes/.test(full) && /About sent and delivered/.test(full), "time zones and times are picked from lists, and only the chosen wait's boxes show");
ok(!/Shortest wait|Most messages/.test(rulesHtml) && /As many a day as WhatsApp allows/.test(rulesHtml), "a campaign from before keeps sending as it did");
const timing = render(React.createElement(StepTimingEditor, { timing: { schedule_mode: "exact", exact_send_at: "2030-01-01T18:30:00.000Z" }, index: 1, hours: { start: "10:00", end: "19:00", days: ["mon", "tue", "wed", "thu", "fri"] }, zone: "Asia/Kolkata", locked: false, onChange: noop })).replace(/&#x27;/g, "'");
ok(/outside the sending hours, so it goes out Wed 2 Jan, 10 AM/.test(timing), "a date outside the sending hours says when it really goes");
const page = render(React.createElement(CampaignEditor, { draft, templates: [tpl], onClose: noop, onSaved: noop }));
ok(/Create campaign/.test(page) && /Mon to Wed/.test(page) && /Templates/.test(page), "the whole editor renders");
ok(/What each lead gets/.test(render(React.createElement(LeadsTab, { audience: "all", audienceOptions: [{ value: "all", label: "All" }], onAudience: noop, sample: { scope: "workspace", total: 2, leads, labels: {} }, cols, steps: es, labels: ["{{1}}"], stepIdx: 0, onStep: noop, canAdd: true, adding: false, onAdd: noop, onLabelsSaved: noop, uploading: false, onUploading: noop, onUploaded: noop, timezone: "Asia/Kolkata", saved: true, running: false } as any))), "the leads page renders");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
