import { NextResponse } from 'next/server';
import { getMockLeadRows } from '@/lib/mock-data';

export const dynamic = 'force-dynamic';

export async function GET() {
    // Demo mode: WhatsApp activity comes from the local lead rows. The pipeline
    // stores wa_N_sent_at as free-text "DD/MM/YYYY HH:MM", so callers continue
    // to filter by date client-side; this endpoint returns every contacted lead.
    const leads = getMockLeadRows().filter(
        r => r.wa_1 != null || (r.whatsapp_conversation != null && r.whatsapp_conversation !== '')
    );

    return new NextResponse(
        // `leads` is canonical; nr_wf mirrors it for any not-yet-updated caller.
        JSON.stringify({ leads, nr_wf: leads, nurture: [], followup: [], owners: [] }),
        {
            status: 200,
            headers: {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store, no-cache, must-revalidate',
            },
        }
    );
}
