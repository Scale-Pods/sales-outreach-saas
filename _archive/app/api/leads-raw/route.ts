import { NextResponse } from 'next/server';
import { getMockLeadRows } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

export async function GET() {
    return NextResponse.json(getMockLeadRows(), { headers: { 'Cache-Control': 'no-store' } });
}
