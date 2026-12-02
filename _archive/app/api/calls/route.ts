import { NextResponse } from 'next/server';
import { getMockCalls } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

/** The three outbound dialer routes used across the workspace. */
export const CALL_ROUTES = ['commercial', 'business', 'residential'] as const;
export type CallRoute = typeof CALL_ROUTES[number];

/** Normalise any raw route-ish string to one of CALL_ROUTES. */
export function normalizeCallRoute(v: any): CallRoute | null {
    const s = String(v || '').trim().toLowerCase();
    if (!s) return null;
    for (const r of CALL_ROUTES) if (s.includes(r)) return r;
    return null;
}

/** Dial attempts that never reached a live conversation. */
export function isNoAnswerStatus(v: any): boolean {
    const s = String(v || '').trim();
    if (!s) return false;
    return /^(no answer|busy|failed|voicemail|declined|unreachable|not reachable|cancel)/i.test(s);
}

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    const includeElevenLabs = searchParams.get('includeElevenLabs') === 'true';

    const calls = getMockCalls(fromParam, toParam).filter(
        c => includeElevenLabs || (c.vapiAccount !== 'elevenlabs' && c.source !== 'elevenlabs')
    );

    return new NextResponse(JSON.stringify(calls), {
        status: 200,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
    });
}
