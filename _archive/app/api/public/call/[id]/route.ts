import { NextResponse } from 'next/server';
import { parseCallTranscript, visibleTurns } from '@/lib/call-transcript';
import { slotForCall } from '@/lib/call-slots';
import { getMockCalls, getMockLeadRowById } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

// Public endpoint — returns ONLY the voice calls (recording + transcript) for
// one lead, keyed by the lead's crm_id (lead_id accepted for older links).
// No email, no raw phone, no other leads. Keep the returned surface minimal.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    let rawId = id;
    try { rawId = decodeURIComponent(id); } catch { /* keep as-is */ }
    rawId = rawId.trim();
    if (!rawId || rawId.length > 200) {
        return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    }

    // Demo mode: resolve the shared link against local lead rows, then collect
    // that lead's calls from the local call log by lead id / crm id / phone.
    const lead = getMockLeadRowById(rawId);
    if (!lead) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const leadKeys = new Set(
        [lead.id, lead.lead_id, lead.crm_id].filter(Boolean).map(String)
    );
    const digits = String(lead.phone || '').replace(/\D/g, '');
    const phoneTail = digits.length >= 7 ? digits.slice(-9) : '';

    const byId = new Map<string, any>();
    for (const c of getMockCalls()) {
        const cDigits = String(c.phone || '').replace(/\D/g, '');
        const matchesLead = leadKeys.has(String(c.leadId)) || leadKeys.has(String(c.crmId));
        const matchesPhone = !!phoneTail && cDigits.endsWith(phoneTail);
        if (!matchesLead && !matchesPhone) continue;
        if (!byId.has(c.id)) byId.set(c.id, c);
    }

    // call_1..8_sentiment+note on the lead row are assigned in chronological
    // order (n8n fills the first empty slot 1→8 as calls happen), so the
    // oldest call maps to slot 1, next to slot 2, etc.
    // Slots are matched to calls by DATE (see lib/call-slots.ts). Matching by
    // chronological index was wrong whenever an attempt (e.g. a no-answer)
    // has a slot but no call-log row.
    //
    // Slot numbers (1-8) must be assigned across ALL attempts in chronological
    // order BEFORE dropping empty ones — a no-transcript call still consumes
    // its slot on the lead row, so filtering first would shift a later call's
    // sentiment/note onto the wrong displayed slot.
    const calls = Array.from(byId.values())
        .map(c => {
            // Demo transcripts label the caller "Lead:"; the shared parser
            // recognises "User:" as the inbound speaker.
            const turns = visibleTurns(parseCallTranscript({
                transcript: String(c.transcript || '').replace(/^Lead:/gim, 'User:'),
            }));
            return {
                id: c.id,
                startedAt: c.startedAt || null,
                durationSeconds: Number(c.durationSeconds) || 0,
                summary: c.callSummary || '',
                recordingUrl: c.recordingUrl || null,
                transcript: turns,
            };
        })
        .sort((a, b) => (a.startedAt ? new Date(a.startedAt).getTime() : 0) - (b.startedAt ? new Date(b.startedAt).getTime() : 0))
        .map((c, i) => {
            const s = slotForCall(lead, c.startedAt);
            return { ...c, callSlot: s ? s.slot : i + 1, sentiment: s?.sentiment ?? null, note: s?.note ?? null };
        })
        // Unanswered / empty attempts add nothing to a shared view — drop after
        // slot assignment, not before.
        .filter(c => c.transcript.length > 0 || c.recordingUrl)
        .sort((a, b) => (b.startedAt ? new Date(b.startedAt).getTime() : 0) - (a.startedAt ? new Date(a.startedAt).getTime() : 0));

    const name = String(
        lead.full_name || [lead.first_name, lead.last_name].filter(Boolean).join(' ') || 'Lead'
    ).trim();
    const maskedPhone = digits.length >= 4 ? `•••• ${digits.slice(-4)}` : null;

    return NextResponse.json({ name, phone: maskedPhone, calls }, { headers: { 'Cache-Control': 'no-store' } });
}
