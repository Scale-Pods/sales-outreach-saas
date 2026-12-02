import { NextResponse } from 'next/server';
import { waStats, rangeFromISO } from '@/lib/channel-metrics';
import { getMockLeadRows } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

export interface WhatsappMetrics {
    totalReachouts: number;
    totalReplies: number;
    replyRate: number;
    totalMessagesSent: number;
    totalPositiveLeads: number;
    dailyTrend: { date: string; reachouts: number; replies: number }[];
    ownerReachouts: number;
    ownerReplies: number;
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
    const fromMs = searchParams.get('from') ? new Date(searchParams.get('from')!).getTime() : Date.now() - 7 * 86400000;
    const toMs = searchParams.get('to') ? new Date(endOfDay(searchParams.get('to')!)).getTime() : Date.now();

    const st = waStats(
        getMockLeadRows(),
        rangeFromISO(new Date(fromMs).toISOString(), new Date(toMs).toISOString())
    );

    const metrics: WhatsappMetrics = {
        totalReachouts: st.uniqueContacted,
        totalReplies: st.replies,
        replyRate: st.uniqueContacted > 0 ? Math.round((st.replies / st.uniqueContacted) * 100) : 0,
        totalMessagesSent: st.messagesSent,
        totalPositiveLeads: st.positiveLeads,
        dailyTrend: st.daily,
        ownerReachouts: 0,
        ownerReplies: 0,
    };

    return new NextResponse(JSON.stringify(metrics), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
}
