/** Small CSV parser (quotes, commas/semicolons/tabs, CRLF) + header mapping for lead uploads. */

export function parseCsv(text: string): string[][] {
    const src = text.replace(/^﻿/, "");
    const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
    const delim = [",", ";", "\t"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let q = false;
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (q) {
            if (ch === '"' && src[i + 1] === '"') {
                cell += '"';
                i++;
            } else if (ch === '"') q = false;
            else cell += ch;
        } else if (ch === '"') q = true;
        else if (ch === delim) {
            row.push(cell);
            cell = "";
        } else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && src[i + 1] === "\n") i++;
            row.push(cell);
            rows.push(row);
            row = [];
            cell = "";
        } else cell += ch;
    }
    if (cell !== "" || row.length) {
        row.push(cell);
        rows.push(row);
    }
    return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export const ALIASES: Record<string, string> = {
    phone: "phone", phone_number: "phone", phonenumber: "phone", mobile: "phone", mobile_number: "phone", number: "phone",
    contact_number: "phone", cell: "phone", telephone: "phone", tel: "phone", whatsapp: "phone",
    first_name: "first_name", firstname: "first_name", first: "first_name", given_name: "first_name",
    last_name: "last_name", lastname: "last_name", last: "last_name", surname: "last_name", family_name: "last_name",
    name: "name", full_name: "name", fullname: "name", contact_name: "name", lead_name: "name",
    email: "email", e_mail: "email", email_address: "email", mail: "email",
    company: "company", company_name: "company", organization: "company", organisation: "company", business: "company", account: "company",
    job_title: "job_title", title: "job_title", designation: "job_title", position: "job_title", role: "job_title",
    website: "website", url: "website", domain: "website",
};

export const normKey = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Rows → lead objects. Unknown columns are kept as custom fields (usable as {{variables}} in the agent prompt). */
export function rowsToLeads(rows: string[][]) {
    if (rows.length < 2) return { leads: [] as Record<string, string>[], columns: [] as string[], phoneColumn: null as string | null };
    const header = rows[0].map((h) => normKey(h) || "column");
    const keys = header.map((h) => ALIASES[h] ?? h);
    const leads = rows.slice(1).map((r) => {
        const o: Record<string, string> = {};
        keys.forEach((k, i) => {
            const v = (r[i] ?? "").trim();
            if (v && !o[k]) o[k] = v;
        });
        if (o.name && !o.first_name) {
            const [first, ...rest] = o.name.split(/\s+/);
            o.first_name = first;
            if (rest.length && !o.last_name) o.last_name = rest.join(" ");
        }
        delete o.name;
        return o;
    });
    const phoneIdx = keys.indexOf("phone");
    return { leads, columns: rows[0], phoneColumn: phoneIdx >= 0 ? rows[0][phoneIdx] : null };
}

export const LEAD_TEMPLATE = "first_name,last_name,phone,email,company,job_title\nJane,Doe,+14155550123,jane@acme.com,Acme Inc,Head of Sales\n";
