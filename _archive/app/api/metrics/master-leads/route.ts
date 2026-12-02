import { NextResponse } from 'next/server';
import { getMockLeadRows } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const from = searchParams.get('from');
    const to = searchParams.get('to');
    let rows = getMockLeadRows();
    if (from && to) {
        const fromMs = new Date(from).getTime();
        const toMs = new Date(to).getTime() + 86399999;
        rows = rows.filter(r => {
            const t = new Date(r.created_at).getTime();
            return t >= fromMs && t <= toMs;
        });
    }
    return NextResponse.json({ totalLeads: rows.length }, { headers: { 'Cache-Control': 'no-store' } });
}
