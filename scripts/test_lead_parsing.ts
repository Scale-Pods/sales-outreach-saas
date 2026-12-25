// Lead upload parsing, tried on the ways people really keep phone numbers, names and columns in sheets.
// Run: npx tsx scripts/test_lead_parsing.ts
import * as XLSX from "xlsx";
import { countryOfTimezone, guessCountry, prettyPhone, readPhone, toCountry } from "../lib/leads/phone";
import { splitName, tidyName } from "../lib/leads/names";
import { buildLeadRows, cellValue, cleanEmail, customCount, customKeys, guessMapping, leadsToSave, remap, tableFromPaste } from "../lib/leads/lead-rows";
import { detectPhoneSlot, parseCsvTextToTable, parseLeadImportFile } from "../lib/email/lead-importer";

/** What a person gets who adds every filled column that is left as a custom field, until there is no room. */
const withExtras = (headers: string[], rows: string[][]) => {
    const map = guessMapping(headers, rows, { whatsapp: true });
    for (const [i, h] of headers.entries()) if (map[h] === "skip" && customCount(map) < 10 && rows.some((r) => cellValue(r[i]))) map[h] = "custom";
    return map;
};
let pass = 0;
let fail = 0;
const ok = (c: unknown, name: string) => (c ? pass++ : (fail++, console.log("FAIL:", name)));
const same = (got: unknown, want: unknown, name: string) => ok(JSON.stringify(got) === JSON.stringify(want), `${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

/* 0. pasted lists where some lines are typed without separators */
const pasted = (text: string) => {
    const t = tableFromPaste(text);
    return buildLeadRows({ headers: t.headers, rows: t.rows, map: guessMapping(t.headers, t.rows, { whatsapp: true }), need: "phone" }).rows.map((r) => [r.lead.first_name ?? "", r.lead.last_name ?? "", r.lead.phone ?? "", r.lead.company ?? ""].join("|"));
};
same(pasted("Test One, +91 98765-43210, Acme\nTest Two - 98765 43211\n(+91) 98765 43212"), ["Test|One|+919876543210|Acme", "Test|Two|+919876543211|", "||+919876543212|"], "a line without commas among lines with them keeps its name and number");
same(pasted("Name,Phone\nAsha Rao,98765 43210\nTest Two - 98765 43211"), ["Asha|Rao|+919876543210|", "Test|Two|+919876543211|"], "the same under a header");
same(pasted("Phone\nTest Two - 98765 43211\nwhatsapp 98765 43212\nRavi (98765 43213)\nMob: 98765 43214"), ["Test|Two|+919876543211|", "||+919876543212|", "Ravi||+919876543213|", "||+919876543214|"], "a label next to a number is never taken for a name");
same(
    buildLeadRows({ headers: ["Phone"], rows: [["Test Two - 98765 43211"], ["Office 98765 43212"], ["98765 43213 R. Naveen"]], map: { Phone: "phone" }, need: "phone" }).rows.map((r) => `${r.lead.first_name ?? ""}|${r.lead.last_name ?? ""}`),
    ["Test|Two", "|", "Naveen|R."],
    "a name typed in the phone column is kept when there is no name column",
);

/* 1. phone numbers: [cell, country, wanted] (null = must be refused, never guessed) */
const IN = "+919876543210";
const phones: [string, string, string | null][] = [
    ["9876543210", "IN", IN],
    ["98765 43210", "IN", IN],
    ["98765-43210", "IN", IN],
    ["(98765) 43-210", "IN", IN],
    ["98765.43210", "IN", IN],
    ["098765 43210", "IN", IN],
    ["+91 98765 43210", "IN", IN],
    ["+91-98765-43210", "IN", IN],
    ["(+91) 98765-43210", "IN", IN],
    ["+91 (0) 98765 43210", "IN", IN],
    ["+91 098765 43210", "IN", IN],
    ["91 98765 43210", "IN", IN],
    ["919876543210", "IN", IN],
    ["0091 98765 43210", "IN", IN],
    ["+91+919876543210", "IN", IN],
    ["91-91-98765-43210", "IN", IN],
    ["+98765 43210", "IN", null], // a plus with no country behind it is asked about, not guessed
    ["+61 41257666", "IN", null], // an Australian number with a digit missing
    ["+91 91 98765 43210", "IN", IN],
    ["+44 7911 23456", "IN", null],
    ["1. 98765 43210", "IN", IN],
    ["98765 43210 (2)", "IN", IN],
    ["98765 43210 91234 56789", "IN", IN],
    ["9876543210 - 9123456789", "IN", IN],
    ["022 4000 1234 / 98765 43210", "IN", IN],
    ["98765 43210ext12", "IN", IN],
    ["+52 1 55 1234 5678", "IN", "+525512345678"],
    ["9198765432", "IN", "+919198765432"],
    ["919198765432", "IN", "+919198765432"],
    // what apps and exports put around it
    ["\u202a+91 98765 43210\u202c", "IN", IN],
    ["+91\u00a098765\u00a043210", "IN", IN],
    ["98765–43210", "IN", IN],
    ["+91‑98765‑43210", "IN", IN],
    ["p:+919876543210", "IN", IN],
    ["'+919876543210", "IN", IN],
    ['="+919876543210"', "IN", IN],
    ["tel:+91-98765-43210", "IN", IN],
    ["whatsapp: +91 98765 43210", "IN", IN],
    ["https://wa.me/919876543210", "IN", IN],
    ["Mob: 98765 43210", "IN", IN],
    ["+91 98765 43210 (WhatsApp)", "IN", IN],
    ["9876543210.0", "IN", IN],
    ["9,876,543,210", "IN", IN],
    ["٩٨٧٦٥٤٣٢١٠", "IN", IN],
    ["९८७६५४३२१०", "IN", IN],
    ["9.19876543210E+11", "IN", IN],
    ["+919876543210 ext 12", "IN", IN],
    ["98765/43210", "IN", IN],
    ["9876543210/11", "IN", IN],
    // other countries
    ["(415) 555-0199", "US", "+14155550199"],
    ["(415) 555-0199", "+1", "+14155550199"],
    ["1-415-555-0199", "US", "+14155550199"],
    ["+1 415-555-0199 x12", "IN", "+14155550199"],
    ["14155550199", "IN", "+14155550199"],
    ["0501234567", "AE", "+971501234567"],
    ["00971 50 123 4567", "IN", "+971501234567"],
    ["07911 123456", "GB", "+447911123456"],
    ["+44 (0)7911 123456", "IN", "+447911123456"],
    ["011 44 7911 123456", "US", "+447911123456"],
    ["+65 9876 5432", "IN", "+6598765432"],
    ["+55 (11) 98765-4321", "IN", "+5511987654321"],
    // not usable: refused with a reason, never turned into someone else's number
    ["9.19877E+11", "IN", null],
    ["+91 98765 4321", "IN", null],
    ["98765432101", "IN", null],
    ["12345", "IN", null],
    ["0000000000", "IN", null],
    ["1234567890", "IN", null],
    ["9876543210", "", null],
    ["31/12/2026", "IN", null],
    ["Rahul", "IN", null],
    ["N/A", "IN", null],
    ["", "IN", null],
];
for (const [cell, country, want] of phones) {
    const r = readPhone(cell, country);
    same(r.ok ? r.e164 : null, want, `phone ${JSON.stringify(cell)} (${country || "no country"})`);
    if (!r.ok) ok(r.reason.length > 3, `a refused number says why: ${cell}`);
}
const reason = (c: string) => ((r) => (r.ok ? "" : r.reason))(readPhone(c, "IN"));
ok(/Excel shortened/.test(reason("9.19877E+11")), "a number Excel shortened says how to fix the file");
same(reason("+91 98765 4321"), "9 digits, but India uses 10", "a missing digit is counted for the person");
ok(/made-up/.test(reason("0000000000")), "a filler number is called one");

const two = readPhone("98765 43210 / +91 98765-43211", "IN");
ok(two.ok && two.e164 === IN && two.extras[0] === "+919876543211", "two numbers in one cell: the first is used, the second kept");
const line = readPhone("022 4000 1234", "IN");
ok(line.ok && /Landline/.test(line.note || ""), "a landline is marked, as it may not be on WhatsApp");
ok(((r) => r.ok && r.assumedCountry)(readPhone("9876543210", "IN")) && !((r) => r.ok && r.assumedCountry)(readPhone("919876543210", "IN")), "it says when the country was assumed");
same(["+91", "91", "91.0", "India", "India (+91)", "in", "USA", "UK", "UAE", "+1", "Germany", "", "hello"].map(toCountry), ["IN", "IN", "IN", "IN", "IN", "IN", "US", "GB", "AE", "US", "DE", null, null], "country names and codes");
same([guessCountry(["98765 43210"]), guessCountry(["(415) 555-0199", "415-555-0188"]), guessCountry(["+971501234567", "0501234568"])], ["IN", "US", "AE"], "the file's country is guessed from its own numbers");
same([countryOfTimezone("Asia/Kolkata"), countryOfTimezone("America/New_York"), countryOfTimezone("Nowhere")], ["IN", "US", null], "a time zone's country");
same(prettyPhone(IN), "+91 98765 43210", "numbers are shown spaced");

/* 2. names */
const names: [string, string, string][] = [
    ["Naveen Kumar", "Naveen", "Kumar"],
    ["Mr. RAHUL SHARMA", "Rahul", "Sharma"],
    ["dr priya nair", "Priya", "Nair"],
    ["Sharma, Rahul", "Rahul", "Sharma"],
    ["R. Naveen", "Naveen", "R."],
    ["S K Gupta", "Gupta", "S K"],
    ["Naveen Kumar (ScalePods)", "Naveen", "Kumar"],
    ["Asha 🚀", "Asha", ""],
    ["Ronald McDonald", "Ronald", "McDonald"],
    ["Mary-Anne O'Brien", "Mary-Anne", "O'Brien"],
    ["John Smith, MBA", "John", "Smith"],
    ["JP", "JP", ""],
    ["प्रिया शर्मा", "प्रिया", "शर्मा"],
    ["", "", ""],
];
for (const [raw, first, last] of names) same(splitName(raw), { first_name: first, last_name: last }, `name ${raw}`);
same([tidyName("RAHUL"), tidyName("rahul"), tidyName("  Rahul  "), tidyName("DeSouza")], ["Rahul", "Rahul", "Rahul", "DeSouza"], "single name fields");

/* 3. cells */
same(["N/A", "null", "-", "#REF!", "None", " x "].map(cellValue), ["", "", "", "", "", "x"], "filler cells count as empty");
same([cleanEmail("Priya <Priya@Acme.com>"), cleanEmail("mailto:a@b.co"), cleanEmail("a@b.co; c@d.co"), cleanEmail("nope")], ["priya@acme.com", "a@b.co", "a@b.co", ""], "emails");

/* 4. columns */
const m = (headers: string[], rows: string[][] = []) => guessMapping(headers, rows);
same(m(["Customer Name", "WhatsApp No.", "Alternate Mobile Number", "Firm", "Order Date"]), { "Customer Name": "full_name", "WhatsApp No.": "phone", "Alternate Mobile Number": "phone_2", Firm: "company", "Order Date": "skip" }, "everyday Indian sheet headers");
same(m(["Company Phone", "Mobile Phone"], [["022 4000 1234", "9876543210"]]), { "Company Phone": "skip", "Mobile Phone": "phone" }, "a mobile wins over the office line");
same(m(["Wife's Phone", "Emergency Contact Number", "Mobile"], [["9876543211", "9876543212", "9876543210"]]).Mobile, "phone", "the lead's own number is used");
ok(!Object.values(m(["Name", "Wife's Phone", "Referred By Mobile"], [["Asha", "9876543211", "9876543212"]])).includes("phone"), "someone else's number is never taken for the lead's");
ok(!Object.values(m(["Name", "Loan No"], [["Asha", "9876543211"]])).includes("phone"), "a loan number that looks like a phone isn't one");
same(guessMapping(["Phone", "WhatsApp No"], [["9876543211", "9876543210"]], { whatsapp: true })["WhatsApp No"], "phone", "for WhatsApp, the WhatsApp column wins");
same(cleanEmail("O'Brien@Acme.com"), "o'brien@acme.com", "an apostrophe in an email stays");
same(guessCountry(["98765 43210", "98765 43211", "98765 43212", "+14155550199"]), "IN", "one foreign number doesn't move the whole file");
same(m(["Name", "Country Code", "Phone"], [["A", "91", "9876543210"]])["Country Code"], "dial_code", "a country code column goes with the phone");
same(m(["Name", "Country Code", "Phone"], [["A", "IN", "9876543210"]])["Country Code"], "country", "a country code column with names is the country");
same(m(["Contact", "Number"], [["Asha Rao", "9876543210"], ["Ravi", "9876543211"]]), { Contact: "full_name", Number: "phone" }, "unclear headers are settled by the values");
same(m(["Contact"], [["9876543210"], ["9876543211"]]), { Contact: "phone" }, "Contact can also be the number");
same(m(["नाम", "फ़ोन"], [["प्रिया", "9876543210"], ["आशा", "9876543211"]]), { नाम: "full_name", "फ़ोन": "phone" }, "headers in another script");
same(m(["Order ID", "Phone"], [["9876543999", "9876543210"]])["Order ID"], "skip", "an order id isn't a phone number");
same(m(["Phone", "WhatsApp opt in", "Phone Type"], [["9876543210", "yes", "mobile"]]), { Phone: "phone", "WhatsApp opt in": "skip", "Phone Type": "skip" }, "columns about a phone aren't the phone");
const extra = m(["Name", "Phone", "Plan", "Renewal Date"], [["A B", "9876543210", "Pro", "31 Dec 2026"]]);
same([extra.Plan, extra["Renewal Date"]], ["skip", "skip"], "other columns wait until the person adds them");
ok(customCount({ Phone: "phone", B: "phone_2", C: "phone_3", D: "custom" }) === 1, "numbers 2 and 3 don't use up custom fields");
same([detectPhoneSlot("Mobile Number 2"), detectPhoneSlot("Phone (2)".replace(/[()]/g, "")), detectPhoneSlot("3rd phone"), detectPhoneSlot("Number"), detectPhoneSlot("Phone status")], [2, 2, 3, null, null], "phone 2 and 3 by their headers");
const r1 = remap({ Name: "full_name", A: "skip", Phone: "phone", Mobile: "skip" }, "A", "first_name");
same([r1.Name, r1.A, remap(r1, "Mobile", "phone").Phone], ["full_name", "first_name", "skip"], "a field sits on one column at a time");
same(customKeys(["Renewal Date?", "Plan", "plan ", "City", "प्लान"], { "Renewal Date?": "custom", Plan: "custom", "plan ": "custom", City: "custom", प्लान: "custom" }, { Plan: "Current plan" }), { "Renewal Date?": "renewal_date", Plan: "current_plan", "plan ": "plan", City: "city_info", प्लान: "column_5" }, "clean names for custom columns, never clashing");

/* 5. sheets */
const t1 = parseCsvTextToTable('December leads,,\n,,\nName,Phone,Size\nAsha,9876543210,5" pipe\nRavi,9876543211,"6"" pipe"\n,,\n');
same(t1, { headers: ["Name", "Phone", "Size"], rows: [["Asha", "9876543210", '5" pipe'], ["Ravi", "9876543211", '6" pipe']] }, "title rows, blank rows and a stray quote");
same(parseCsvTextToTable("9876543210,Asha,Acme\n9876543211,Ravi,Zed").rows.length, 2, "a list with no header keeps its first lead");
same(parseCsvTextToTable("sep=;\nName;Phone\nAsha;9876543210"), { headers: ["Name", "Phone"], rows: [["Asha", "9876543210"]] }, "Excel's sep= line");
same(parseCsvTextToTable("Phone,Phone\n9876543210,9876543211").headers, ["Phone", "Phone 2"], "two columns with one name stay apart");
same(m(["Phone", "Phone 2"], [["9876543210", "9876543211"]]), { Phone: "phone", "Phone 2": "phone_2" }, "and the second is the backup number");

(async () => {
    const ws = XLSX.utils.aoa_to_sheet([["Name", "Phone", "Renewal", "Discount", "Fee", "Paid"], ["Asha Rao", 919876543210, new Date(Date.UTC(2026, 11, 31)), 0.15, 150000, true]]);
    ws["B2"].z = "0.00E+00";
    ws["D2"].z = "0%";
    ws["E2"].z = '"₹"#,##0';
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Read me"], ["Exported by ops"]]), "Notes");
    XLSX.utils.book_append_sheet(wb, ws, "Leads");
    const x = await parseLeadImportFile({ buffer: XLSX.write(wb, { type: "array", bookType: "xlsx" }), filename: "leads.xlsx" });
    same(x.rows[0], ["Asha Rao", "919876543210", "31 Dec 2026", "15%", "₹150,000", "Yes"], "Excel cells read as the person sees them, the phone with every digit, from the sheet that has leads");
    const latin = new Uint8Array([..."Name,Phone\nJos"].map((c) => c.charCodeAt(0)).concat([0xe9], [..." Silva,+5511987654321\n"].map((c) => c.charCodeAt(0))));
    same((await parseLeadImportFile({ buffer: latin, filename: "leads.csv" })).rows[0][0], "José Silva", "a Windows CSV keeps its accents");

    const mixed = new Uint8Array([...new TextEncoder().encode("Name,Phone,Due\nJosé,9876543210,₹500\nZoë"), 0xe9, ...new TextEncoder().encode(",9876543211,₹700\n")]);
    ok((await parseLeadImportFile({ buffer: mixed, filename: "leads.csv" })).rows[0][0] === "José", "one broken byte doesn't break every accent in the file");
    const book = (sheets: [string, unknown[][]][], date1904 = false) => {
        const b = XLSX.utils.book_new();
        for (const [n, rows] of sheets) XLSX.utils.book_append_sheet(b, XLSX.utils.aoa_to_sheet(rows), n);
        if (date1904) {
            b.Workbook = { ...(b.Workbook ?? {}), WBProps: { date1904: true } };
            b.Sheets[sheets[0][0]]["B2"] = { t: "n", v: 44925, z: "d mmm yyyy" };
        }
        return XLSX.write(b, { type: "array", bookType: "xlsx" });
    };
    const two = await parseLeadImportFile({ buffer: book([["Raj", [["Asha", "9876543210"], ["Ravi", "9876543211"]]], ["Old", [["Name", "Phone"], ["Zed", "9876543299"]]]]), filename: "l.xlsx" });
    same([two.sheet, two.rows.length], ["Raj", 2], "a first sheet of leads with no header row is used, and named");
    same((await parseLeadImportFile({ buffer: book([["L", [["Phone", "Due"], ["9876543210", 0]]]], true), filename: "l.xlsx" })).rows[0][1], "31 Dec 2026", "dates from an older Mac Excel file are right");
    same(parseCsvTextToTable("Call list 98765 00000,,\nName,Phone,Due\nAsha,9876543210,500").headers, ["Name", "Phone", "Due"], "a phone number in the title isn't the first lead");
    same(parseCsvTextToTable("Asha,12345,500\nRavi,9876543211,700").rows.length, 2, "a first lead with a broken number doesn't become the header");

    /* 6. pasted lists */
    same(tableFromPaste("9876543210\n98765 43211\n+91 98765-43212").rows.length, 3, "numbers, one per line");
    same(tableFromPaste("9876543210, 9876543211, 9876543212").rows.length, 3, "numbers all on one line");
    same(tableFromPaste("Asha Rao - 98765 43210\nRavi: 9876543211"), { headers: ["Name", "Phone"], rows: [["Asha Rao", "98765 43210"], ["Ravi", "9876543211"]] }, "a name and a number with no separator");
    same(tableFromPaste("Name\tMobile\tPlan\nAsha\t9876543210\tPro").headers, ["Name", "Mobile", "Plan"], "cells copied from Excel");

    /* 7. the leads */
    const table = parseCsvTextToTable(
        [
            "Full Name,Mobile,Alt Mobile,Country,Email,Plan,Renewal Date",
            "MR RAHUL SHARMA,98765 43210,,India,rahul@acme.com,Pro,31 Dec 2026",
            "Asha Rao,+1 (415) 555-0199,,USA,,Basic,N/A",
            "Omar,050 123 4567,,UAE,,Pro,1 Jan 2027",
            "Rahul S,+91-98765-43210,,India,,Pro,2 Feb 2027",
            "Ravi,12345,98765 43299,India,,Pro,",
            "Meena,98765,,India,meena@acme.com,Pro,",
            "Kiran,98765 43215 / 98765 43216,,India,rahul@acme.com,,",
            ",,,,,,",
        ].join("\n"),
    );
    const map = withExtras(table.headers, table.rows);
    const out = buildLeadRows({ ...table, map, country: "IN", need: "phone" });
    same(out.counts, { ready: 3, check: 2, duplicate: 1, unusable: 1 }, "each row is accounted for");
    same(out.leads.map((l) => l.phone), [IN, "+14155550199", "+971501234567", "+919876543299", "+919876543215"], "the lead's own country reads its number");
    same([out.leads[0].first_name, out.leads[0].last_name, out.leads[0].custom_variables], ["Rahul", "Sharma", { plan: "Pro", renewal_date: "31 Dec 2026" }], "name and custom columns");
    same(out.leads[1].custom_variables, { plan: "Basic" }, "N/A isn't kept as a value");
    ok(/Same number as row 1/.test(out.rows[3].note || ""), "the same number twice is one lead");
    ok(/using phone 2/.test(out.rows[4].note || ""), "a broken first number falls back to the second");
    ok(out.rows[5].status === "unusable" && /Too short/.test(out.rows[5].note || ""), "no usable number: left out, with the reason");
    ok(!out.leads[4].email && out.leads[4].custom_variables?.phone_2 === "+919876543216", "a shared email doesn't swallow a second person, and the second number is kept");
    const fixed = buildLeadRows({ ...table, map, country: "IN", need: "phone", fixes: { 5: "98765 43217" } });
    ok(fixed.counts.unusable === 0 && fixed.leads.some((l) => l.phone === "+919876543217"), "a number fixed on screen is used");
    same(leadsToSave(out).map((l) => l.phone), out.leads.map((l) => l.phone), "numbers whose country the row gave are saved in full");
    const guessedRows = buildLeadRows({ headers: ["Phone"], rows: [["98765 43210"], ["+91 98765 43211"]], map: { Phone: "phone" }, country: "IN", need: "phone" });
    same(leadsToSave(guessedRows).map((l) => l.phone), ["9876543210", "+919876543211"], "a guessed country isn't used for the lead's time zone");
    const any = buildLeadRows({ ...table, map, country: "IN", need: "any" });
    ok(any.leads.some((l) => l.email === "meena@acme.com" && !l.phone), "for email, a bad number doesn't lose the lead");
    const coded = parseCsvTextToTable("Name,Country Code,Phone\nA,+971,501234567\nB,91,9876543210\nC,,9876543211");
    same(buildLeadRows({ ...coded, map: guessMapping(coded.headers, coded.rows), need: "phone" }).leads.map((l) => l.phone), ["+971501234567", IN, "+919876543211"], "a separate country code column is joined to the number");
    const big = parseCsvTextToTable(`Phone,A,B,C,D,E,F,G,H,I,J\n9876543210,${Array(10).fill("ü".repeat(900)).join(",")}`);
    const vars = buildLeadRows({ ...big, map: withExtras(big.headers, big.rows), need: "phone" }).leads[0].custom_variables;
    ok(Buffer.byteLength(JSON.stringify(vars)) <= 8192, "long cells are cut so the server doesn't refuse the whole file");
    const many = Array.from({ length: 20000 }, (_, i) => [`Lead ${i}`, `98${String(10000000 + i)}`, "Pro"]);
    const t0 = Date.now();
    const bulk = buildLeadRows({ headers: ["Name", "Phone", "Plan"], rows: many, map: { Name: "full_name", Phone: "phone", Plan: "custom" }, need: "phone" });
    const ms = Date.now() - t0;
    ok(bulk.leads.length === 20000 && ms < 8000, `20,000 rows are read quickly (${ms} ms)`);
    console.log(`20,000 rows in ${ms} ms`);

    console.log(`${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
})();
