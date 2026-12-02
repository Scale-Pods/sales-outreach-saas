import { NextResponse } from 'next/server';
import { getMockLeadRows } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

// Public endpoint — returns ONLY the email-thread fields for one lead, keyed by
// the lead's email address (or, for older links, lead_id / crm_id). No phone, no
// other PII, no other rows. Keep the returned surface minimal.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    // App Router already url-decodes route params; decode again defensively for
    // double-encoded links, then normalise.
    let rawId = id;
    try { rawId = decodeURIComponent(id); } catch { /* keep as-is */ }
    rawId = rawId.trim();
    if (!rawId || rawId.length > 200) {
        return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    }

    // Demo mode: resolve the shared link against local lead rows. Email links
    // match case-insensitively; id-based links keep crm_id/lead_id as fallbacks.
    const needle = rawId.toLowerCase();
    const isEmail = rawId.includes('@');
    const list = getMockLeadRows().filter(r => {
        const email = String(r.email || '').toLowerCase();
        const leadId = String(r.lead_id || '').toLowerCase();
        const crmId = String(r.crm_id || '').toLowerCase();
        const id = String(r.id || '').toLowerCase();
        return isEmail
            ? email === needle
            : crmId === needle || leadId === needle || id === needle;
    });

    if (!list.length) {
        return NextResponse.json({ error: 'Not found', key: rawId }, { status: 404 });
    }

    // Prefer the row that actually has an email conversation.
    const hasConv = (r: any) => {
        const c = r?.email_conversation;
        if (Array.isArray(c)) return c.length > 0;
        if (typeof c === 'string') return c.trim() !== '' && c.trim() !== '[]';
        return !!c;
    };
    const row = list.find(hasConv) || list[0];

    const name = String(
        row.full_name || [row.first_name, row.last_name].filter(Boolean).join(' ') || 'Lead'
    ).trim();

    return NextResponse.json({
        name,
        email: row.email || null,
        email_conversation: row.email_conversation ?? [],
        email_reply_track: row.email_reply_track ?? null,
        email_sentiment: row.email_sentiment ?? null,
        email_note: row.email_note ?? null,
        property_type: row.property_type ?? null,
        property_category: row.property_category ?? null,
    }, { headers: { 'Cache-Control': 'no-store' } });
}
