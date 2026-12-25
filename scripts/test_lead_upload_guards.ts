// Uploads made to break the app: zip bombs, renamed files, giant sheets and cells. And the odd but
// honest files that must still work.
// Run: npx tsx scripts/test_lead_upload_guards.ts
import zlib from "node:zlib";
import * as XLSX from "xlsx";
import { parseLeadImportFile } from "../lib/email/lead-importer";
import { importLeadsIntoWorkspace } from "../lib/email/lead-import-core";
import { zipProblem } from "../lib/leads/zip-guard";
import { WHATSAPP_IMPORT_LIMITS } from "../lib/leads/limits";
import { buildLeadRows, customColumns, guessMapping, tableFromPaste } from "../lib/leads/lead-rows";
import { isFullNameHeader } from "../lib/leads/headers";

let pass = 0;
let fail = 0;
const ok = (c: unknown, name: string) => (c ? pass++ : (fail++, console.log("FAIL:", name)));

type Part = { name: string; data: Buffer; /** what the archive claims, when it lies */ claims?: number; method?: number; flags?: number; packed?: Buffer };
function zip(parts: Part[], repeatEntry = 0): Buffer {
    const files: Buffer[] = [];
    const list: Buffer[] = [];
    let at = 0;
    for (const p of parts) {
        const packed = p.packed ?? zlib.deflateRawSync(p.data, { level: 9 });
        const size = p.claims ?? p.data.length;
        const crc = zlib.crc32(p.data);
        const name = Buffer.from(p.name);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(p.flags ?? 0, 6);
        local.writeUInt16LE(p.method ?? 8, 8);
        local.writeUInt32LE(crc >>> 0, 14);
        local.writeUInt32LE(packed.length, 18);
        local.writeUInt32LE(size, 22);
        local.writeUInt16LE(name.length, 26);
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(20, 4);
        entry.writeUInt16LE(20, 6);
        entry.writeUInt16LE(p.flags ?? 0, 8);
        entry.writeUInt16LE(p.method ?? 8, 10);
        entry.writeUInt32LE(crc >>> 0, 16);
        entry.writeUInt32LE(packed.length, 20);
        entry.writeUInt32LE(size, 24);
        entry.writeUInt16LE(name.length, 28);
        entry.writeUInt32LE(at, 42);
        files.push(local, name, packed);
        list.push(entry, name);
        at += 30 + name.length + packed.length;
        // many entries pointing at one packed block: the "overlapping" zip bomb
        for (let i = 0; i < repeatEntry; i++) list.push(entry, name);
    }
    const dir = Buffer.concat(list);
    const n = parts.length * (1 + repeatEntry);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(n, 8);
    end.writeUInt16LE(n, 10);
    end.writeUInt32LE(dir.length, 12);
    end.writeUInt32LE(at, 16);
    return Buffer.concat([...files, dir, end]);
}
const xlsxParts = (sheet: string, extra: Partial<Part> = {}): Part[] => [
    { name: "[Content_Types].xml", data: Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>') },
    { name: "_rels/.rels", data: Buffer.from('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
    { name: "xl/workbook.xml", data: Buffer.from('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="L" sheetId="1" r:id="rId1"/></sheets></workbook>') },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheet}</worksheet>`), ...extra },
];
const cell = (r: string, v: string) => `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`;
const good = `<sheetData><row r="1">${cell("A1", "Name")}${cell("B1", "Phone")}</row><row r="2">${cell("A2", "Asha")}${cell("B2", "9876543210")}</row></sheetData>`;
const read = async (buffer: Uint8Array, filename: string) => {
    const t0 = Date.now();
    try {
        return { table: await parseLeadImportFile({ buffer, filename, limits: WHATSAPP_IMPORT_LIMITS }), error: "", ms: Date.now() - t0 };
    } catch (e: any) {
        return { table: null, error: String(e?.message ?? e), ms: Date.now() - t0 };
    }
};
const refused = async (buffer: Uint8Array, filename: string, why: RegExp, name: string, within = 6000) => {
    const r = await read(buffer, filename);
    ok(!r.table && why.test(r.error) && r.ms < within, `${name}: ${r.table ? "it was read" : r.error} (${r.ms} ms)`);
};

(async () => {
    /* zip bombs */
    ok((await read(zip(xlsxParts(good)), "l.xlsx")).table?.rows.length === 1, "a plain Excel file made by hand is read");
    const zeros = Buffer.alloc(300 * 1024 * 1024, 32);
    const packedZeros = zlib.deflateRawSync(zeros, { level: 9 });
    ok(packedZeros.length < 400_000, "300 MB of spaces packs to under 400 KB");
    await refused(zip([...xlsxParts(good), { name: "xl/media/x.bin", data: Buffer.alloc(0), packed: packedZeros, claims: zeros.length }]), "leads.xlsx", /unpacks to far more/, "a zip bomb that says its size");
    await refused(zip([...xlsxParts(good), { name: "xl/media/x.bin", data: Buffer.alloc(0), packed: packedZeros, claims: 1000 }]), "leads.xlsx", /unpacks to far more|damaged/, "a zip bomb that lies about its size");
    const half = zlib.deflateRawSync(zeros.subarray(0, 60 * 1024 * 1024), { level: 9 });
    await refused(zip([...xlsxParts(good), { name: "a.bin", data: Buffer.alloc(0), packed: half, claims: 60 * 1024 * 1024 }, { name: "b.bin", data: Buffer.alloc(0), packed: half, claims: 60 * 1024 * 1024 }]), "leads.xlsx", /unpacks to far more/, "parts that are only too big together");
    await refused(zip([...xlsxParts(good), { name: "o.bin", data: Buffer.alloc(200_000, 65) }], 700), "leads.xlsx", /unpacks to far more/, "thousands of entries on one block");
    await refused(zip([...xlsxParts(good), { name: "s.xml", data: Buffer.from("x".repeat(5000)), claims: 10 }]), "leads.xlsx", /damaged/, "a small lie about size");
    await refused(zip(xlsxParts(good, { flags: 1 })), "leads.xlsx", /password/, "a file with a password");
    await refused(zip(xlsxParts(good, { method: 14 })), "leads.xlsx", /damaged/, "an unusual packing method");
    const cut = zip(xlsxParts(good));
    await refused(cut.subarray(0, cut.length - 40), "leads.xlsx", /./, "a file cut off halfway");
    ok((await zipProblem(new Uint8Array(100))) !== null, "bytes that aren't an archive");

    /* renamed files */
    const inner = zip([{ name: "bomb.zip", data: Buffer.from("PK") }]);
    await refused(inner, "leads.xlsx", /ZIP archive/, "a zip renamed to xlsx");
    await refused(zip(xlsxParts(good)), "leads.csv", /renamed/, "an xlsx renamed to csv");
    await refused(Buffer.from("MZ\x90\x00program"), "leads.csv", /executable/, "a program renamed to csv");
    await refused(Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 0]), Buffer.alloc(50)]), "leads.csv", /GZIP/, "gzip renamed to csv");
    await refused(Buffer.from("%PDF-1.7 ..."), "leads.xlsx", /PDF/, "a PDF renamed to xlsx");
    await refused(zip([{ name: "word/document.xml", data: Buffer.from("<a/>") }]), "leads.xlsx", /Word/, "a Word file renamed to xlsx");
    await refused(Buffer.from("Name,Phone\nA,9876543210"), "leads.exe", /extension/, "an extension we don't take");
    await refused(Buffer.alloc(16 * 1024 * 1024, 65), "leads.csv", /15 MB/, "a file over the size limit");

    /* giant sheets */
    const far = await read(zip(xlsxParts(`<dimension ref="A1:XFD1048576"/><sheetData><row r="1">${cell("A1", "Name")}${cell("B1", "Phone")}</row><row r="2">${cell("A2", "Asha")}${cell("B2", "9876543210")}</row></sheetData>`)), "l.xlsx");
    ok(far.table?.rows.length === 1 && far.ms < 3000, `a sheet that claims 17 billion cells is read by what's in it (${far.error} ${far.ms} ms)`);
    const wideCol = await read(zip(xlsxParts(`<sheetData><row r="1">${cell("A1", "Name")}${cell("B1", "Phone")}${cell("XFD1", "Note")}</row><row r="2">${cell("A2", "Asha")}${cell("B2", "9876543210")}${cell("XFD2", "x")}</row></sheetData>`)), "l.xlsx");
    ok(wideCol.table?.headers.join() === "Name,Phone,Note" && wideCol.ms < 3000, `a stray cell in the last column costs nothing (${wideCol.error} ${wideCol.table?.headers.length} ${wideCol.ms} ms)`);
    await refused(Buffer.from(`Name,Phone\n${Array.from({ length: 10_050 }, (_, i) => `L${i},98${10000000 + i}`).join("\n")}`), "l.csv", /more than 10,000 rows/, "a CSV with too many rows");
    ok((await read(Buffer.from(`Name,Phone\n${Array.from({ length: 10_000 }, (_, i) => `L${i},98${10000000 + i}`).join("\n")}`), "l.csv")).table?.rows.length === 10_000, "exactly 10,000 rows is fine");
    const tall = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(tall, XLSX.utils.aoa_to_sheet([["Name", "Phone"], ...Array.from({ length: 30_000 }, (_, i) => [`L${i}`, `98${10000000 + i}`])]), "L");
    await refused(new Uint8Array(XLSX.write(tall, { type: "array", bookType: "xlsx" })), "l.xlsx", /more than 10,000 rows/, "an Excel file with too many rows", 12_000);
    await refused(Buffer.from(`Phone,${Array.from({ length: 150 }, (_, i) => `c${i}`).join(",")}\n9876543210,${"x,".repeat(149)}x`), "l.csv", /more than 100 columns/, "too many columns");
    await refused(Buffer.from(`Phone\n9876543210${",".repeat(4_000_000)}`), "l.csv", /columns/, "millions of commas on a line");
    ok((await read(Buffer.from(`Name,Phone${",".repeat(300)}\nA,9876543210${",".repeat(300)}`), "l.csv")).table?.headers.length === 2, "empty columns at the end are only the sheet's margin");
    await refused(Buffer.from(JSON.stringify(Array.from({ length: 10_001 }, (_, i) => ({ phone: `98${10000000 + i}` })))), "l.json", /more than 10,000 rows/, "a JSON list with too many leads");
    await refused(Buffer.from(JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ phone: "9876543210", [`k${i}`]: 1 })))), "l.json", /columns/, "JSON with a new key on every line");
    await refused(Buffer.from("[".repeat(3_000_000)), "l.json", /./, "JSON nested millions deep");

    /* giant cells */
    const novel = "lorem ipsum 98 ".repeat(700_000);
    const long = await read(Buffer.from(`Name,Phone,Notes\nAsha,9876543210,"${novel}"\nRavi,9876543211,ok`), "l.csv");
    ok(long.table?.rows[0][2].length === 2000 && long.table.rows.length === 2, `a 10 MB cell is cut, and the rows after it stay (${long.error})`);
    const open = await read(Buffer.from(`Name,Phone\nAsha,9876543210\n"${"a".repeat(5_000_000)}`), "l.csv");
    ok(open.table?.rows[0][0] === "Asha" && open.table.rows[1][0].length === 2000 && open.ms < 4000, "a quote that never closes only costs its own row");
    for (const [what, text] of [["letters", "a".repeat(2000)], ["digits", "9".repeat(2000)], ["spaces", `a${" ".repeat(1998)}b`], ["dashes", `Asha ${"- ".repeat(990)}`], ["brackets", "(".repeat(2000)], ["emails", "a@".repeat(1000)], ["mixed", "9 a-".repeat(500)]] as const) {
        const rows = Array.from({ length: 10_000 }, () => [text, text, text, text]);
        const t0 = Date.now();
        const map = guessMapping(["Name", "Phone", "Email", "Note"], rows, { whatsapp: true });
        const out = buildLeadRows({ headers: ["Name", "Phone", "Email", "Note"], rows, map: { ...map, Name: "full_name", Phone: "phone", Email: "email", Note: "custom" }, need: "phone" });
        const ms = Date.now() - t0;
        ok(out.leads.length === 0 && ms < 15_000, `10,000 rows of ${what} don't stall the page (${ms} ms)`);
        const t1 = Date.now();
        try {
            tableFromPaste(Array.from({ length: 900 }, () => text).join("\n"), WHATSAPP_IMPORT_LIMITS);
        } catch {
            /* refused is fine */
        }
        ok(Date.now() - t1 < 4000, `pasted ${what} don't stall the page (${Date.now() - t1} ms)`);
    }

    /* what the server takes, whoever sends it */
    const many = await importLeadsIntoWorkspace(null, "w", Array.from({ length: 10_001 }, () => ({ phone: "9876543210" })));
    ok(many.status === 413, "the server refuses a request with too many leads");
    ok((await importLeadsIntoWorkspace(null, "w", [{ phone: "9876543210", custom_fields: { a: "x".repeat(9000) } }])).status === 400, "…and oversized extra fields");
    ok((await importLeadsIntoWorkspace(null, "w", [{ phone: "9876543210", custom_variables: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`c${i}`, "x"])) }])).status === 400, "…and more than ten custom fields");

    /* any name for the name */
    for (const h of ["Name", "fullName", "Full Name", "customer_name", "employeeName", "Employee Name", "Client Name", "Buyer name", "CONTACT PERSON", "Lead Name", "Owner Name", "Patient's Name".replace("'s", ""), "nombre", "Name of the customer", "accountant_name"]) ok(isFullNameHeader(h), `${h} is a person's name`);
    for (const h of ["Company Name", "Product name", "File name", "First name", "Last Name", "Father Name", "Bank Name", "City name", "Agent Name", "Project_name", "username"]) ok(!isFullNameHeader(h), `${h} isn't`);
    const names = (headers: string[], rows: string[][]) => {
        const map = guessMapping(headers, rows, { whatsapp: true });
        return buildLeadRows({ headers, rows, map, need: "phone" }).leads.map((l) => `${l.first_name ?? ""}|${l.last_name ?? ""}`).join(";");
    };
    ok(names(["employeeName", "Mobile"], [["Asha Rao", "9876543210"], ["Ravi", "9876543211"]]) === "Asha|Rao;Ravi|", "employeeName is the lead's name");
    const mixed = names(["Name", "First Name", "Last Name", "Phone"], [["Asha Rao", "", "", "9876543210"], ["", "Ravi", "Kumar", "9876543211"], ["Meena Iyer", "Meena", "", "9876543212"], ["", "", "", "9876543213"], ["", "", "Khan", "9876543214"]]);
    ok(mixed === "Asha|Rao;Ravi|Kumar;Meena|Iyer;|;|Khan", `whichever name a row has is used, and none is needed: ${mixed}`);
    const three = buildLeadRows({ headers: ["WhatsApp 1", "WhatsApp 2", "WhatsApp 3"], rows: [["9876543210", "9876543211", "9876543212"], ["", "", "9876543213"]], map: guessMapping(["WhatsApp 1", "WhatsApp 2", "WhatsApp 3"], [["9876543210", "9876543211", "9876543212"]], { whatsapp: true }), need: "phone" });
    ok(JSON.stringify(three.leads.map((l) => [l.phone, l.custom_variables?.phone_2, l.custom_variables?.phone_3])) === JSON.stringify([["+919876543210", "+919876543211", "+919876543212"], ["+919876543213", null, null]]), `three numbers, and any one of them is enough: ${JSON.stringify(three.leads)}`);
    ok(customColumns(["A", "B", "C"], { A: "custom", B: "custom", C: "skip" }, { B: "", A: "" }).join() === "B,A", "custom fields stay in the order they were added");

    console.log(`${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
})();
