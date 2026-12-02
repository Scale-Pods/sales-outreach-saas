import { NextResponse } from 'next/server';
import { waStats, emailStats, rangeFromISO } from '@/lib/channel-metrics';
import { getMockCalls, getMockLeadRows } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

export interface MasterMetrics {
    totalLeads: number;
    oldestLeadDate: string | null;
    totalWaReachouts: number;
    totalWaReplies: number;
    totalEmailsSent: number;
    totalEmailReplies: number;
    totalVoiceCalls: number;
    voiceCallCost: number;
    leadsDaily: { date: string; leads: number }[];
    ownerVoiceCalls: number;
    normalVapiCost: number;
    ownerVapiCost: number;
    totalOwnerLeads: number;
    ownerWaReachouts: number;
    ownerWaReplies: number;
}

function endOfDay(iso: string): string {
    const d = new Date(iso);
    if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) {
        d.setUTCHours(23, 59, 59, 999);
    }
    return d.toISOString();
}

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const fromISO = searchParams.get('from') || new Date(Date.now() - 7 * 86400000).toISOString();
    const toISO = searchParams.get('to') ? endOfDay(searchParams.get('to')!) : endOfDay(new Date().toISOString());
    const fromMs = new Date(fromISO).getTime();
    const toMs = new Date(toISO).getTime();

    const allRows = getMockLeadRows();
    const rows = allRows.filter(r => {
        const t = new Date(r.created_at).getTime();
        return t >= fromMs && t <= toMs;
    });
    const callRows = getMockCalls(fromISO, toISO);

    const range = rangeFromISO(fromISO, toISO);
    const wa = waStats(allRows, range);
    const em = emailStats(allRows, range);

    let oldestDate: string | null = null;
    const dailyMap: Record<string, number> = {};
    rows.forEach(r => {
        const dt = r.created_at;
        if (dt) {
            if (!oldestDate || dt < oldestDate) oldestDate = dt;
            const key = new Date(dt).toISOString().slice(0, 10);
            dailyMap[key] = (dailyMap[key] || 0) + 1;
        }
    });

    const voiceCallCost = callRows.reduce((sum, c) => sum + c.costValue, 0);
    const leadsDaily = Object.entries(dailyMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, leads]) => ({ date, leads }));

    const metrics: MasterMetrics = {
        totalLeads: rows.length,
        oldestLeadDate: oldestDate,
        totalWaReachouts: wa.uniqueContacted,
        totalWaReplies: wa.replies,
        totalEmailsSent: em.emailsSent,
        totalEmailReplies: em.replies,
        totalVoiceCalls: callRows.length,
        voiceCallCost,
        leadsDaily,
        ownerVoiceCalls: 0,
        normalVapiCost: voiceCallCost,
        ownerVapiCost: 0,
        totalOwnerLeads: 0,
        ownerWaReachouts: 0,
        ownerWaReplies: 0,
    };

    return new NextResponse(JSON.stringify(metrics), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
}
