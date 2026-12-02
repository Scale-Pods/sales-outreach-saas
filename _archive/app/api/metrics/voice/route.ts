import { NextResponse } from 'next/server';
import { telephonyCost } from '@/lib/telephony-cost';
import { slotForCall } from '@/lib/call-slots';
import { isPositiveCall } from '@/lib/call-positive';
import { normalizeCallRoute, isNoAnswerStatus, CALL_ROUTES } from '@/app/api/calls/route';
import { getMockCalls, getMockLeadRows, type DemoCall } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

export interface VoiceMetrics {
    totalCalls: number;
    totalDuration: number;
    avgDuration: number;
    totalCost: number;
    avgCost: number;
    completedCalls: number;
    answeredCalls: number;
    successRate: number;
    // Overall (not board-split) rates across every call in range — the real
    // metrics the Voice Analytics cards read. "Completed" means the call
    // ended via status assistant-ended-call or customer-ended-call.
    pickupRate: number;
    completionRate: number;
    positiveRate: number;
    b2bCalls: number;
    b2cCalls: number;
    b2bConnected: number;
    b2bQualified: number;
    b2bPickupRate: number;
    b2bCompletionRate: number;
    b2bPositiveCount: number;
    b2bPositiveRate: number;
    b2cConnected: number;
    b2cQualified: number;
    b2cPickupRate: number;
    b2cCompletionRate: number;
    b2cPositiveCount: number;
    b2cPositiveRate: number;
    allTimeB2bCalls: number;
    allTimeB2cCalls: number;
    dailyVolume: { date: string; calls: number; cost: number }[];
    hourlyDistribution: { hour: number; calls: number }[];
    durationBuckets: { label: string; calls: number }[];
    costByDay: { date: string; calls: number; cost: number }[];
    positiveCount: number;
    curiousCount: number;
    positiveOrCuriousRate: number;
    noAnswerCalls: number;
    recordingCount: number;
    sentimentBreakdown: { positive: number; negative: number; neutral: number; curious: number };
    /** Per outbound-dialer route (commercial/business/residential): total
     *  dial attempts (connected + no-answer), connected-only count, and
     *  no-answer/no-connect count, in the selected date range. */
    routeBreakdown: Record<string, { calls: number; connected: number; noAnswer: number; positive: number; inbound: number }>;
}

function endOfDay(iso: string): string {
    const d = new Date(iso);
    if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) {
        d.setUTCHours(23, 59, 59, 999);
    }
    return d.toISOString();
}

/** Map a normalised demo call onto the compact fields the aggregation needs. */
function callRow(c: DemoCall) {
    return {
        id: c.id,
        started_at: c.startedAt,
        created_at: c.startedAt,
        customer_phone: c.phone,
        customer_name: c.name,
        duration_seconds: c.durationSeconds,
        // Demo calls carry the real end reason separately from the display
        // status; no-answer attempts are spelled out so the no-answer rule
        // below picks them up.
        status: c.isNoAnswer ? 'no answer' : (c.endedReason || c.status),
        cost_usd: c.agentCost,
        vapi_account: c.vapiAccount,
        recording_url: c.recordingUrl,
        assistantId: c.assistantId,
        type: c.isInbound ? 'inboundPhoneCall' : 'outboundPhoneCall',
        lead_id: c.leadId,
        sentiment: c.sentiment,
    };
}

function getSuccessStatus(status: string | null): boolean {
    if (!status) return false;
    const s = status.toLowerCase();
    return s === 'ended' || s === 'customer-ended-call' || s === 'assistant-ended-call' || s === 'voicemail';
}

/** A call "completed" only when it ended via a real conversation end reason —
 *  either side hanging up on a live call — not voicemail, error, or any other
 *  end reason. Used for both pickup and completion rate. */
function isCompletedCall(status: string | null): boolean {
    if (!status) return false;
    const s = status.toLowerCase();
    return s === 'assistant-ended-call' || s === 'customer-ended-call';
}

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');

    const fromISO = fromParam || new Date(Date.now() - 7 * 86400000).toISOString();
    const toISO = toParam ? endOfDay(toParam) : endOfDay(new Date().toISOString());

    // Demo mode: both the calls and the lead slots (sentiment / call_route) come
    // from local deterministic data.
    const datedRows = getMockCalls(fromISO, toISO).map(callRow);
    const allTimeRows = getMockCalls().map(callRow);
    const leadRows = getMockLeadRows();

    const leadByKey = new Map<string, any>();
    const leadByPhone = new Map<string, any>();
    for (const l of leadRows) {
        if (l.lead_id) leadByKey.set(String(l.lead_id), l);
        if (l.crm_id) leadByKey.set(String(l.crm_id), l);
        const cp = String(l.phone || '').replace(/\D/g, '');
        if (cp.length >= 6) leadByPhone.set(cp, l);
    }
    const sentimentById = new Map<string, string | null>();
    for (const r of datedRows) {
        let lead = r.lead_id ? leadByKey.get(String(r.lead_id)) : undefined;
        if (!lead) {
            const cp = String(r.customer_phone || '').replace(/\D/g, '');
            if (cp.length >= 6) lead = leadByPhone.get(cp);
        }
        if (!lead) continue;
        // Each call uses ITS OWN slot (matched by call date), same as /api/calls.
        // Fall back to the demo call's own sentiment when no slot date matches.
        sentimentById.set(r.id, slotForCall(lead, r.started_at || r.created_at)?.sentiment || r.sentiment || null);
    }

    // ── Aggregate dated rows ────────────────────────────────────────────────
    let totalCalls = 0, totalDuration = 0, totalCost = 0;
    let completedCalls = 0, answeredCalls = 0, positiveCount = 0, curiousCount = 0, recordingCount = 0;
    let noAnswerCalls = 0;
    let sentimentPos = 0, sentimentNeg = 0, sentimentNeutral = 0, sentimentCurious = 0;
    // Overall pickup/completion — "completed" = real conversation end reason.
    let overallCompletedCount = 0;
    const dailyMap: Record<string, { calls: number; cost: number }> = {};
    const hourlyMap: Record<number, number> = {};
    const durationBuckets = [
        { label: '0-15s', min: 0, max: 15, count: 0 },
        { label: '15-30s', min: 15, max: 30, count: 0 },
        { label: '30-60s', min: 30, max: 60, count: 0 },
        { label: '1-2m', min: 60, max: 120, count: 0 },
        { label: '2-5m', min: 120, max: 300, count: 0 },
        { label: '5m+', min: 300, max: Infinity, count: 0 },
    ];

    let b2bCalls = 0, b2cCalls = 0;
    let b2bConnected = 0, b2cConnected = 0;
    let b2bCompleted = 0, b2cCompleted = 0;
    let b2bPositiveCount = 0, b2cPositiveCount = 0;

    const routeBreakdown: VoiceMetrics['routeBreakdown'] = {};
    for (const route of CALL_ROUTES) {
        routeBreakdown[route] = { calls: 0, connected: 0, noAnswer: 0, positive: 0, inbound: 0 };
    }

    datedRows.forEach((r: any) => {
        const dur = r.duration_seconds || 0;
        const isInboundRow = r.type === 'inboundPhoneCall' || r.type === 'Inbound';
        const telephony = telephonyCost({ durationSeconds: dur, customerPhone: r.customer_phone, isInbound: isInboundRow });
        const cost = (r.cost_usd || 0) + telephony;
        const account = (r.vapi_account || '').toUpperCase();
        const isSuccess = getSuccessStatus(r.status);
        const isCompleted = isCompletedCall(r.status);
        const isNoAnswer = isNoAnswerStatus(r.status);
        const isB2b = account === 'B2B';
        const isB2c = account === 'B2C';

        totalCalls++;
        totalDuration += dur;
        totalCost += cost;
        if (r.recording_url) recordingCount++;
        if (isNoAnswer) noAnswerCalls++;

        if (isSuccess) {
            completedCalls++;
            answeredCalls++;
        }
        if (isCompleted) overallCompletedCount++;

        // Shared positive-call rule (sentiment positive/curious, positive lead
        // status or stage, and a call of at least 15 seconds) — lib/call-positive.ts.
        const sentiment = String(sentimentById.get(r.id) || '').toLowerCase();
        const sentLead = r.lead_id ? leadByKey.get(String(r.lead_id)) : undefined;
        const sentLeadByPhone = sentLead ?? leadByPhone.get(String(r.customer_phone || '').replace(/\D/g, ''));
        const isPositive = isPositiveCall({
            sentiment,
            leadStatus: sentLeadByPhone?.lead_status,
            leadStage: sentLeadByPhone?.lead_stage,
            durationSeconds: dur,
        });
        const isCurious = !isPositive && sentiment.includes('curious');
        if (isPositive) { sentimentPos++; positiveCount++; }
        else if (isCurious) { sentimentCurious++; curiousCount++; }
        else if (sentiment.includes('negative')) sentimentNeg++;
        else sentimentNeutral++;

        // Route comes from the matched lead's call_route, falling back to the
        // Vapi account for inbound callers with no lead row.
        let routeLead = r.lead_id ? leadByKey.get(String(r.lead_id)) : undefined;
        if (!routeLead) {
            const cp = String(r.customer_phone || '').replace(/\D/g, '');
            if (cp.length >= 6) routeLead = leadByPhone.get(cp);
        }
        const route = (routeLead ? normalizeCallRoute(routeLead.call_route) : null) ?? normalizeCallRoute(r.vapi_account);
        if (route) {
            routeBreakdown[route].calls++;
            if (isInboundRow) routeBreakdown[route].inbound++;
            if (isCompleted) routeBreakdown[route].connected++;
            if (isPositive) routeBreakdown[route].positive++;
            if (isNoAnswer) routeBreakdown[route].noAnswer++;
        }

        if (isB2b) {
            b2bCalls++;
            // Pickup = the call reached a live conversation end, not just duration.
            if (isCompleted) b2bConnected++;
            if (isCompleted) b2bCompleted++;
            if (isPositive) b2bPositiveCount++;
        } else if (isB2c) {
            b2cCalls++;
            if (isCompleted) b2cConnected++;
            if (isCompleted) b2cCompleted++;
            if (isPositive) b2cPositiveCount++;
        }

        // Daily volume
        if (r.started_at || r.created_at) {
            const dayKey = new Date(r.started_at || r.created_at).toISOString().slice(0, 10);
            if (!dailyMap[dayKey]) dailyMap[dayKey] = { calls: 0, cost: 0 };
            dailyMap[dayKey].calls++;
            dailyMap[dayKey].cost += cost;
        }

        // Hourly distribution
        if (r.started_at || r.created_at) {
            const hour = new Date(r.started_at || r.created_at).getUTCHours();
            hourlyMap[hour] = (hourlyMap[hour] || 0) + 1;
        }

        // Duration buckets
        for (const bucket of durationBuckets) {
            if (dur >= bucket.min && dur < bucket.max) {
                bucket.count++;
                break;
            }
        }
    });

    // ── All-time aggregation ────────────────────────────────────────────────
    let allTimeB2bCalls = 0, allTimeB2cCalls = 0;
    allTimeRows.forEach((r: any) => {
        const account = (r.vapi_account || '').toUpperCase();
        if (account === 'B2B') allTimeB2bCalls++;
        else if (account === 'B2C') allTimeB2cCalls++;
    });

    // ── Build response ──────────────────────────────────────────────────────
    const dailyVolume = Object.entries(dailyMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, d]) => ({ date, calls: d.calls, cost: d.cost }));

    const hourlyDistribution = Array.from({ length: 24 }, (_, h) => ({
        hour: h,
        calls: hourlyMap[h] || 0,
    }));

    const avgDuration = totalCalls > 0 ? totalDuration / totalCalls : 0;
    const avgCost = totalCalls > 0 ? totalCost / totalCalls : 0;
    const successRate = totalCalls > 0 ? (completedCalls / totalCalls) * 100 : 0;
    // Pickup rate and completion rate are the same definition here — both
    // measure "reached a real conversation end" (assistant/customer ended
    // the call), across every call in range, not just a B2B/B2C subset.
    const overallRate = totalCalls > 0 ? Math.round((overallCompletedCount / totalCalls) * 1000) / 10 : 0;
    const overallPositiveRate = totalCalls > 0 ? Math.round((sentimentPos / totalCalls) * 1000) / 10 : 0;
    const overallPositiveOrCuriousRate = totalCalls > 0 ? Math.round((sentimentPos / totalCalls) * 1000) / 10 : 0;

    const metrics: VoiceMetrics = {
        totalCalls,
        totalDuration,
        avgDuration,
        totalCost,
        avgCost,
        completedCalls,
        answeredCalls,
        successRate: Math.round(successRate * 10) / 10,
        pickupRate: overallRate,
        completionRate: overallRate,
        positiveRate: overallPositiveRate,
        positiveOrCuriousRate: overallPositiveOrCuriousRate,
        noAnswerCalls,
        b2bCalls,
        b2cCalls,
        b2bConnected,
        b2bQualified: b2bPositiveCount,
        b2bPickupRate: b2bCalls > 0 ? Math.round((b2bConnected / b2bCalls) * 1000) / 10 : 0,
        b2bCompletionRate: b2bCalls > 0 ? Math.round((b2bCompleted / b2bCalls) * 1000) / 10 : 0,
        b2bPositiveCount: b2bPositiveCount,
        b2bPositiveRate: b2bCalls > 0 ? Math.round((b2bPositiveCount / b2bCalls) * 1000) / 10 : 0,
        b2cConnected,
        b2cQualified: b2cPositiveCount,
        b2cPickupRate: b2cCalls > 0 ? Math.round((b2cConnected / b2cCalls) * 1000) / 10 : 0,
        b2cCompletionRate: b2cCalls > 0 ? Math.round((b2cCompleted / b2cCalls) * 1000) / 10 : 0,
        b2cPositiveCount: b2cPositiveCount,
        b2cPositiveRate: b2cCalls > 0 ? Math.round((b2cPositiveCount / b2cCalls) * 1000) / 10 : 0,
        allTimeB2bCalls,
        allTimeB2cCalls,
        dailyVolume,
        hourlyDistribution,
        durationBuckets: durationBuckets.map(b => ({ label: b.label, calls: b.count })),
        costByDay: dailyVolume,
        positiveCount,
        curiousCount,
        recordingCount,
        sentimentBreakdown: { positive: sentimentPos, negative: sentimentNeg, neutral: sentimentNeutral, curious: sentimentCurious },
        routeBreakdown,
    };

    return new NextResponse(JSON.stringify(metrics), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, no-cache, must-revalidate' },
    });
}
