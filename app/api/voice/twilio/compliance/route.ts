import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { storedCredential } from "@/lib/voice/vapi/server";
import { storage } from "@/lib/supabase/admin";
import { saveBundle, syncBundles } from "@/lib/voice/twilio/records";

/**
 * Twilio Regulatory Compliance, end to end, on the tenant's own Twilio account:
 * many countries (UK, EU, Australia, …) only sell numbers with an approved "bundle" — the
 * business / person details (end-user), an address and supporting documents.
 *
 *   GET  ?action=requirements&country=GB&type=Mobile&endUser=business → what that country asks for
 *   GET  ?action=bundles                                               → bundles with their review status
 *   GET  ?action=addresses                                             → addresses on the account
 *   GET  ?action=bundle&sid=BU…                                        → one bundle + latest evaluation
 *   POST multipart: payload (JSON) + file_<n>                          → creates address, end-user, documents,
 *        bundle, assigns them, evaluates and (if compliant) submits for Twilio review
 */
const NUMBERS = "https://numbers.twilio.com/v2/RegulatoryCompliance";
const UPLOAD = "https://numbers-upload.twilio.com/v2/RegulatoryCompliance";
const TYPE: Record<string, string> = { Local: "local", Mobile: "mobile", TollFree: "toll-free", National: "national" };

async function creds() {
    const s = await requireRealWorkspace();
    const c = await storedCredential(s.workspaceId, "twilio");
    if (!c?.accountSid || !c?.authToken) throw new HttpError(400, "Connect Twilio first (Agent studio → Setup).");
    return { sid: c.accountSid, token: c.authToken, email: s.email, workspaceId: s.workspaceId };
}

async function tw<T = any>(c: { sid: string; token: string }, url: string, init: { method?: string; form?: Record<string, string>; body?: FormData } = {}): Promise<T> {
    const res = await fetch(url, {
        method: init.method ?? "GET",
        headers: {
            Authorization: "Basic " + Buffer.from(`${c.sid}:${c.token}`).toString("base64"),
            ...(init.form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: init.form ? new URLSearchParams(init.form).toString() : init.body,
        signal: AbortSignal.timeout(30_000),
        cache: "no-store",
    }).catch(() => {
        throw new HttpError(502, "Could not reach Twilio.");
    });
    const text = await res.text();
    let data: any = {};
    try {
        data = text ? JSON.parse(text) : {};
    } catch {
        data = { message: text.slice(0, 300) };
    }
    if (!res.ok) throw new HttpError(400, `Twilio: ${data?.message || `HTTP ${res.status}`}`);
    return data as T;
}

type Field = { key: string; label: string; description: string };
const fieldsOf = (r: any): Field[] =>
    (r?.detailed_fields?.length ? r.detailed_fields : (r?.fields ?? []).map((f: string) => ({ machine_name: f, friendly_name: f.replace(/_/g, " "), description: "" }))).map((f: any) => ({
        key: f.machine_name,
        label: f.friendly_name || f.machine_name,
        description: f.description || "",
    }));

export const GET = handle(async (req) => {
    const c = await creds();
    const sp = new URL(req.url).searchParams;
    const action = sp.get("action");

    if (action === "requirements") {
        const country = (sp.get("country") || "").toUpperCase().slice(0, 2);
        const type = TYPE[sp.get("type") || "Local"] ?? "local";
        const endUser = sp.get("endUser") === "individual" ? "individual" : "business";
        const r = await tw<any>(c, `${NUMBERS}/Regulations?IsoCountry=${country}&NumberType=${type}&EndUserType=${endUser}&IncludeConstraints=true&PageSize=5`);
        const reg = (r.results ?? [])[0];
        if (!reg) return { required: false, country, type, endUser };
        const req_ = reg.requirements ?? {};
        const documents = (req_.supporting_document ?? []).flat().map((d: any) => ({
            requirement: d.requirement_name || d.name,
            name: d.name,
            description: d.description || "",
            accepted: (d.accepted_documents ?? []).map((a: any) => ({ type: a.type, name: a.name, fields: fieldsOf(a), isAddress: /address/i.test(a.type) && !(a.fields ?? []).length })),
        }));
        const endUserFields = (req_.end_user ?? []).flatMap((e: any) => fieldsOf(e));
        if (!endUserFields.length && !documents.length) return { required: false, country, type, endUser };
        return {
            required: true,
            country,
            type,
            endUser,
            regulationSid: reg.sid,
            regulationName: reg.friendly_name,
            endUserFields,
            documents,
            needsAddress: documents.some((d: any) => d.accepted.some((a: any) => /address/i.test(a.type) || a.fields.some((f: Field) => /address/i.test(f.key)))),
        };
    }

    if (action === "bundles") {
        const r = await tw<any>(c, `${NUMBERS}/Bundles?PageSize=50`);
        const bundles = (r.results ?? []).map((b: any) => ({ sid: b.sid, name: b.friendly_name, status: b.status, regulationSid: b.regulation_sid, email: b.email, validUntil: b.valid_until, created: b.date_created, updated: b.date_updated }));
        await syncBundles(c.workspaceId, bundles); // keep Supabase's copy (twilio_compliance_bundles) current
        return { bundles };
    }

    if (action === "addresses") {
        const r = await tw<any>(c, `https://api.twilio.com/2010-04-01/Accounts/${c.sid}/Addresses.json?PageSize=50`);
        return { addresses: (r.addresses ?? []).map((a: any) => ({ sid: a.sid, name: a.customer_name, street: a.street, city: a.city, region: a.region, postalCode: a.postal_code, country: a.iso_country, validated: a.validated, verified: a.verified })) };
    }

    if (action === "bundle") {
        const sid = String(sp.get("sid") || "");
        if (!/^BU[0-9a-f]{32}$/i.test(sid)) throw new HttpError(400, "Invalid bundle");
        const [b, ev] = await Promise.all([tw<any>(c, `${NUMBERS}/Bundles/${sid}`), tw<any>(c, `${NUMBERS}/Bundles/${sid}/Evaluations?PageSize=1`).catch(() => ({ results: [] }))]);
        const last = (ev.results ?? [])[0];
        await saveBundle(c.workspaceId, { bundle_sid: sid, friendly_name: b.friendly_name, status: b.status, failure_reason: b.failure_reason ?? null, ...(last ? { problems: problemsOf(last) } : {}) });
        return { sid, name: b.friendly_name, status: b.status, failureReason: b.failure_reason ?? null, evaluation: last ? { status: last.status, problems: problemsOf(last) } : null };
    }
    throw new HttpError(400, "Unknown action");
});

/** Twilio's evaluation → readable list of what is missing. */
function problemsOf(ev: any): string[] {
    const out: string[] = [];
    for (const r of ev?.results ?? []) {
        if (r.passed) continue;
        const fails = (r.fields ?? []).filter((f: any) => !f.passed).map((f: any) => `${f.friendly_name || f.object_field}: ${f.failure_reason || "missing"}`);
        out.push(`${r.friendly_name || r.requirement_friendly_name || r.object_type}${fails.length ? ` — ${fails.join("; ")}` : r.failure_reason ? ` — ${r.failure_reason}` : ""}`);
    }
    return out;
}

type Payload = {
    country: string;
    type: string;
    endUserType: "business" | "individual";
    regulationSid: string;
    friendlyName: string;
    email: string;
    endUser: Record<string, string>;
    address?: { customerName: string; street: string; city: string; region: string; postalCode: string; country: string } | null;
    addressSid?: string | null;
    documents: { type: string; name: string; attributes: Record<string, string>; fileKey?: string | null; isAddress?: boolean }[];
};

export const POST = handle(async (req) => {
    const c = await creds();
    const form = await req.formData().catch(() => null);
    if (!form) throw new HttpError(400, "Send the form as multipart/form-data");
    let p: Payload;
    try {
        p = JSON.parse(String(form.get("payload") || "{}"));
    } catch {
        throw new HttpError(400, "Invalid form");
    }
    if (!/^RN[0-9a-f]{32}$/i.test(p.regulationSid || "")) throw new HttpError(400, "Load the country's requirements first");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email || "")) throw new HttpError(400, "Add the e-mail Twilio should send review updates to");

    // 1) address (reuse an existing one or create it)
    let addressSid = p.addressSid && /^AD[0-9a-f]{32}$/i.test(p.addressSid) ? p.addressSid : null;
    if (!addressSid && p.address?.street) {
        const a = p.address;
        const created = await tw<any>(c, `https://api.twilio.com/2010-04-01/Accounts/${c.sid}/Addresses.json`, {
            method: "POST",
            form: { CustomerName: a.customerName, Street: a.street, City: a.city, Region: a.region, PostalCode: a.postalCode, IsoCountry: (a.country || p.country).toUpperCase(), FriendlyName: `${p.friendlyName} address`.slice(0, 64) },
        });
        addressSid = created.sid;
    }

    // 2) end-user (the business or person the number is for)
    const endUser = await tw<any>(c, `${NUMBERS}/EndUsers`, { method: "POST", form: { FriendlyName: p.friendlyName.slice(0, 64), Type: p.endUserType, Attributes: JSON.stringify(p.endUser ?? {}) } });

    // 3) supporting documents (files go to Twilio's upload host; a private copy goes to Supabase Storage)
    const items: string[] = [endUser.sid];
    const docRecords: { type: string; name: string; twilio_sid: string | null; file_name: string | null; storage_path: string | null; file?: File }[] = [];
    for (const d of p.documents ?? []) {
        if (d.isAddress) {
            if (addressSid) items.push(addressSid);
            continue;
        }
        const attrs: Record<string, unknown> = { ...d.attributes };
        if (addressSid) attrs.address_sids = [addressSid];
        const fd = new FormData();
        fd.set("FriendlyName", `${p.friendlyName} · ${d.name}`.slice(0, 64));
        fd.set("Type", d.type);
        fd.set("Attributes", JSON.stringify(attrs));
        const file = d.fileKey ? form.get(d.fileKey) : null;
        if (file && typeof file !== "string") fd.set("File", file, file.name);
        const doc = await tw<any>(c, `${UPLOAD}/SupportingDocuments`, { method: "POST", body: fd });
        items.push(doc.sid);
        docRecords.push({ type: d.type, name: d.name, twilio_sid: doc.sid, file_name: file && typeof file !== "string" ? file.name : null, storage_path: null, file: file && typeof file !== "string" ? file : undefined });
    }

    // 4) bundle + assignments
    const bundle = await tw<any>(c, `${NUMBERS}/Bundles`, { method: "POST", form: { FriendlyName: p.friendlyName.slice(0, 64), Email: p.email, RegulationSid: p.regulationSid } });
    const assignErrors: string[] = [];
    for (const sid of items) {
        await tw(c, `${NUMBERS}/Bundles/${bundle.sid}/ItemAssignments`, { method: "POST", form: { ObjectSid: sid } }).catch((e: Error) => assignErrors.push(`${sid}: ${e.message}`));
    }

    // 5) check it, then submit for review
    const ev = await tw<any>(c, `${NUMBERS}/Bundles/${bundle.sid}/Evaluations`, { method: "POST", form: {} }).catch(() => null);
    const problems = [...assignErrors, ...(ev ? problemsOf(ev) : [])];
    const compliant = ev?.status === "compliant";
    if (compliant) await tw(c, `${NUMBERS}/Bundles/${bundle.sid}`, { method: "POST", form: { Status: "pending-review" } });

    // 6) everything that was submitted is saved for the workspace in Supabase
    for (const [i, d] of docRecords.entries()) {
        if (!d.file) continue;
        const path = `${c.workspaceId}/${bundle.sid}/${i + 1}-${d.file.name.replace(/[^\w.\-]+/g, "_").slice(-80)}`;
        d.storage_path = await storage
            .upload("compliance-docs", path, await d.file.arrayBuffer(), d.file.type || "application/octet-stream")
            .then(() => path)
            .catch(() => null);
    }
    const finalProblems = compliant ? [] : problems.length ? problems : ["Twilio did not accept the bundle yet. Check the details and documents and submit again."];
    await saveBundle(c.workspaceId, {
        bundle_sid: bundle.sid,
        friendly_name: p.friendlyName,
        country: p.country,
        number_type: p.type,
        end_user_type: p.endUserType,
        regulation_sid: p.regulationSid,
        status: compliant ? "pending-review" : "draft",
        email: p.email,
        end_user_sid: endUser.sid,
        address_sid: addressSid,
        end_user: p.endUser ?? {},
        address: p.address ?? null,
        documents: docRecords.map(({ file: _f, ...r }) => r),
        problems: finalProblems,
        created_via: "scalepods",
        submitted_at: compliant ? new Date().toISOString() : null,
    });
    return compliant
        ? { ok: true, bundleSid: bundle.sid, addressSid, status: "pending-review", problems: [] }
        : { ok: false, bundleSid: bundle.sid, addressSid, status: "draft", problems: finalProblems };
});
