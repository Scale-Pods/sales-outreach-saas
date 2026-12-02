import { NextResponse } from 'next/server';
import { getMockLeadRows } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const from = searchParams.get('from');
    const to = searchParams.get('to');
    const isAllMode = from === 'all' || !from;

    let rows = getMockLeadRows();
    if (!isAllMode && from) {
        const fromMs = new Date(from).getTime();
        const toMs = to ? new Date(to).getTime() + 86399999 : Date.now();
        rows = rows.filter(r => {
            const t = new Date(r.created_at).getTime();
            return t >= fromMs && t <= toMs;
        });
    }

    return NextResponse.json(
        { outreach: rows, nr_wf: rows, followup: [], nurture: [], master_leads: rows },
        { headers: { 'Cache-Control': 'no-store' } }
    );
}
