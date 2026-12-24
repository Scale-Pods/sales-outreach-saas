// The WhatsApp campaign editor's data checks: every column the leads have (both places the importers
// keep extra columns), each lead's value per variable, who gets skipped, and phone 2/3 from uploaded columns.
// Run: npx tsx scripts/test_whatsapp_campaign_editor.ts
import { dataColumns, leadOutcome, stepCoverage } from "../lib/whatsapp/campaign-data";
import { leadValue, renderText } from "../lib/whatsapp/variables";
import { orderedLeadPhones, phonesFromColumns } from "../lib/whatsapp/multi-phone";
import { autoMapImportHeaders, detectPasteFirstColumn, normalizeMessyPhone, splitFullName } from "../lib/email/lead-importer";

let pass = 0;
let fail = 0;
const ok = (c: unknown, name: string) => (c ? pass++ : (fail++, console.log("FAIL:", name)));

// the CSV importer keeps extra columns in custom_variables; older rows have custom_fields
const leads = [
    { id: "1", first_name: "Naveen", last_name: "", company: "ScalePods", phone_e164: "+919800000001", custom_variables: { industry: "SaaS", city_tier: "1" } },
    { id: "2", first_name: "Priya", last_name: "Nair", company: "", phone_e164: "+919800000002", custom_fields: { industry: "Retail" } },
    { id: "3", first_name: "", last_name: "", company: "Acme", phone_e164: "+919800000003", custom_variables: {} },
];

ok(leadValue(leads[0], "industry") === "SaaS", "an uploaded column from the CSV importer (custom_variables) is readable");
ok(leadValue(leads[1], "industry") === "Retail", "an older column (custom_fields) is still readable");
ok(renderText("{{first_name}} at {{industry}}", leads[0]) === "Naveen at SaaS", "fixed text fills uploaded columns too");

const cols = dataColumns(leads, { industry: "Industry" });
const ind = cols.find((c) => c.key === "industry");
ok(ind?.kind === "column" && ind.filled === 2 && ind.label === "Industry", "the industry column shows with its saved name and 2 of 3 leads");
ok(cols.find((c) => c.key === "last_name")?.filled === 1, "last name counts only leads that have it");
ok(cols[0].filled >= cols[cols.length - 1].filled, "columns with data come first");

const params = ["{{first_name}}|skip", "{{company}}|default:your team", "{{industry}}"];
const o1 = leadOutcome(params, leads[0]);
ok(o1.sends && o1.cells.map((c) => c.value).join("/") === "Naveen/ScalePods/SaaS", "a lead with every value sends, with its own values");
const o2 = leadOutcome(params, leads[1]);
ok(o2.sends && o2.cells[1].state === "default" && o2.cells[1].value === "your team", "an empty company uses the default text, shown as a default");
const o3 = leadOutcome(params, leads[2]);
ok(!o3.sends && /first name/.test(o3.reason || ""), `a lead with no first name is skipped, with the reason (${o3.reason})`);
const unset = leadOutcome(["{{industry}}"], leads[2]);
ok(!unset.sends && unset.cells[0].state === "missing", "an empty value with no rule is flagged, never replaced by a hidden word");
const ai = leadOutcome(["ai:one line about them", "{{first_name}}"], leads[0]);
ok(ai.sends && ai.cells[0].state === "ai", "an AI variable is marked as written at send time");
ok(!leadOutcome(["", "{{first_name}}"], leads[0]).sends, "a variable not chosen yet stops the step");

const cov = stepCoverage(params, leads);
ok(cov.sends === 2 && cov.skipped === 1, "coverage: 2 leads get the step, 1 is skipped");
ok(cov.params[0].filled === 2 && cov.params[0].missing === 1 && cov.params[1].usedDefault === 1, "coverage per variable: filled, default and missing counts");

// phone 2 and 3 from uploaded columns, tried in order
const multi = { phone_e164: "+919800000010", custom_variables: { "Phone 3": "98000 00012", phone_2: "+91 98000-00011", notes: "x" } };
ok(phonesFromColumns(multi).map((p) => p.number).join(",") === "+919800000011,+919800000012", "Phone 2 and Phone 3 columns are read in priority order");
ok(orderedLeadPhones(multi).join(",") === "+919800000010,+919800000011,+919800000012", "the lead's own number first, then 2, then 3");
ok(orderedLeadPhones({ ...multi, phone_numbers: [{ number: "+919800000099", priority: 2 }] }).join(",") === "+919800000010,+919800000099", "saved extra numbers win over the upload columns");

const map = autoMapImportHeaders(["Name", "Phone", "Phone 2", "Alt mobile", "Company"]);
ok(map["Phone"] === "phone" && map["Phone 2"] === "custom" && map["Alt mobile"] === "custom", "the importer keeps Phone 2 and alternate numbers as columns instead of dropping them");

ok(detectPasteFirstColumn("+91 98765 43210, Naveen Kumar, ScalePods\n9876543211, Priya, Acme") === "phone", "a phone-first paste is recognised");
const n = normalizeMessyPhone("(98765) 43-210", "+91");
ok(n.ok && n.e164 === "+919876543210", "a messy Indian number becomes +91…");
const sp = splitFullName("Naveen Kumar Rao");
ok(sp.first_name === "Naveen" && sp.last_name === "Kumar Rao", "a full name splits into first and last");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
