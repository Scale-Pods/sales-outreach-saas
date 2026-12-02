import { NextResponse } from 'next/server';
import { consolidateLeads } from "@/lib/leads-utils";
import { getMockLeadRows } from "@/lib/mock-data";

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ customerId: string }> }) {
    const { customerId } = await params;
    const decodedId = decodeURIComponent(customerId);
    const searchVal = decodedId.toLowerCase().trim();
    const searchPhoneRaw = searchVal.replace(/\D/g, '');
    const searchPhone = (searchPhoneRaw.length >= 7 && searchPhoneRaw.length <= 15) ? searchPhoneRaw : '';

    // strip any legacy id prefix
    const prefixes = ['intro-', 'followup-', 'nurture-', 'master-', 'owner-'];
    let rawId = searchVal;
    for (const p of prefixes) {
        if (searchVal.startsWith(p)) { rawId = searchVal.slice(p.length); break; }
    }

    // Demo mode: resolve the shared link against the local lead rows. The
    // comparison covers crm_id, lead_id and the lead's phone (all lower-cased),
    // matching the single-column filters the endpoint used previously.
    const rows = getMockLeadRows().filter(l => {
        const leadId = String(l.lead_id || '').toLowerCase();
        const crmId = String(l.crm_id || '').toLowerCase();
        const id = String(l.id || '').toLowerCase();
        const phone = String(l.phone || '').replace(/\D/g, '');
        return leadId === rawId || crmId === rawId || id === rawId ||
            (!!searchPhone && phone === searchPhone);
    });

    const consolidated = consolidateLeads({ outreach: rows });

    if (consolidated.length > 0) {
        const match = consolidated.find(l =>
            String(l.id).toLowerCase() === searchVal ||
            String(l.crm_id || '').toLowerCase() === searchVal ||
            (searchPhone && String(l.phone).replace(/\D/g, '') === searchPhone)
        ) || consolidated[0];
        return NextResponse.json({ lead: match, owner: null });
    }

    return NextResponse.json({ error: "Lead not found" }, { status: 404 });
}
