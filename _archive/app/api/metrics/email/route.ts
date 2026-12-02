import { NextResponse } from 'next/server';
import { emailStats, rangeFromISO } from '@/lib/channel-metrics';
import { boardOf, matchesBoard, type EmailBoardKey } from '@/lib/email-board';
import { getMockLeadRows } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

export interface EmailMetrics {
    totalEmailsSent: number;
    totalReplies: number;
    replyRate: number;
    totalPosSentiment: number;
    totalNegSentiment: number;
    totalEoiLeads: number;
    totalLeadsEmailed: number;
    perStep: number[];
    dailyTrend: { date: string; sent: number; replies: number }[];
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
    const board = (searchParams.get('board') || 'all') as EmailBoardKey;

    const st = emailStats(
        getMockLeadRows(),
        rangeFromISO(new Date(fromMs).toISOString(), new Date(toMs).toISOString()),
        r => matchesBoard(r, board)
    );

    const metrics: EmailMetrics = {
        totalEmailsSent: st.emailsSent,
        totalReplies: st.replies,
        replyRate: st.emailsSent > 0 ? Math.round((st.replies / st.emailsSent) * 100) : 0,
        totalPosSentiment: st.posSentiment,
        totalNegSentiment: st.negSentiment,
        totalEoiLeads: st.eoiLeads,
        totalLeadsEmailed: st.uniqueEmailed,
        perStep: st.perStep,
        dailyTrend: st.daily,
    };

    return new NextResponse(JSON.stringify(metrics), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
}
