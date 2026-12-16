import { NextRequest, NextResponse } from "next/server";
import { HttpError, requireSession } from "@/lib/platform/api";
import { enforceRateLimit } from "@/lib/email/rate-limit";

import { promises as dns } from "dns";

/** Live deliverability check for a sending domain: MX, SPF, DMARC and DKIM. */
export async function GET(req: NextRequest) {
    // Not covered by proxy.ts (its matcher skips /api outside /api/email), so this
    // route must check the session itself.
    try {
        await requireSession();
    } catch (e) {
        const status = e instanceof HttpError ? e.status : 401;
        return NextResponse.json({ error: e instanceof Error ? e.message : 'Not signed in' }, { status });
    }
    const limited = enforceRateLimit({ namespace: 'dns-check', limit: 30, windowMs: 60_000, request: req });
    if (limited) return limited;
    const { searchParams } = new URL(req.url);
    const domain = (searchParams.get("domain") || "").trim().toLowerCase();
    const selector = (searchParams.get("selector") || "google").trim().toLowerCase();

    if (!/^(?!-)[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/.test(domain) || !/^[a-z0-9._-]{1,63}$/.test(selector)) {
        return NextResponse.json({ error: "Enter a valid domain, e.g. yourcompany.com" }, { status: 400 });
    }

    const txt = async (name: string) => {
        try {
            return (await dns.resolveTxt(name)).map((r) => r.join(""));
        } catch {
            return [];
        }
    };

    const [mx, rootTxt, dmarcTxt, dkimTxt] = await Promise.all([
        dns.resolveMx(domain).catch(() => []),
        txt(domain),
        txt(`_dmarc.${domain}`),
        txt(`${selector}._domainkey.${domain}`),
    ]);

    const spf = rootTxt.find((r) => r.toLowerCase().startsWith("v=spf1")) ?? null;
    const dmarc = dmarcTxt.find((r) => r.toLowerCase().startsWith("v=dmarc1")) ?? null;
    const dkim = dkimTxt.find((r) => r.toLowerCase().includes("p=")) ?? null;

    return NextResponse.json({
        domain,
        mx: { ok: mx.length > 0, value: mx.sort((a, b) => a.priority - b.priority).map((m) => m.exchange).slice(0, 3).join(", ") || null },
        spf: { ok: !!spf, value: spf },
        dmarc: { ok: !!dmarc, value: dmarc, policy: dmarc?.match(/p=(\w+)/i)?.[1]?.toLowerCase() ?? null },
        dkim: { ok: !!dkim, value: dkim ? `${dkim.slice(0, 60)}…` : null, selector },
    });
}
