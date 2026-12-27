import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { buildPreviewLinks, sanitizeIcpFilters } from '@/lib/lead-gen';
import { emailLlmFetch } from '@/lib/email/ai-budget';
import { heuristicParseNl } from '@/lib/lead-gen/heuristic-nl';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ParseNlSchema = z.object({
  prompt: z.string().trim().min(3).max(1200),
  platform: z.enum(['all', 'apollo', 'hunter', 'pdl', 'prospeo', 'forager']).default('all'),
  limit: z.number().int().min(1).max(2000).optional(),
});

const NL_SYSTEM_PROMPT = `You convert B2B ICP descriptions into strict JSON matching this schema. Never output URLs or prose.
Return ONLY valid JSON:
{
  "titles": string[],
  "excludeTitles": string[],
  "seniorities": ("owner"|"founder"|"c_suite"|"vp"|"director"|"manager"|"senior")[],
  "departments": string[],
  "personLocations": string[],
  "companyLocations": string[],
  "industries": string[],
  "keywords": string[],
  "excludeKeywords": string[],
  "companyNames": string[],
  "companyDomains": string[],
  "companySize": "1-10"|"11-50"|"51-200"|"201-500"|"501-1000"|"1001-5000"|"5001+"|null,
  "companyType": "private"|"public"|"non_profit"|"educational"|"government"|"self_employed"|null,
  "technologies": string[],
  "revenueRange": string|null,
  "fundingStage": string|null,
  "yearFoundedMin": number|null,
  "yearFoundedMax": number|null,
  "emailStatus": ("verified"|"likely_to_engage"|"unverified")[],
  "hasPhone": boolean|null,
  "revealMode": "preview"|"email_only"|"phone_only"|"email_and_phone",
  "limit": number,
  "unsupported": string[]
}
Rules:
- Split joined titles like "founders and CEOs" into ["founder", "ceo"].
- Normalize typos like "realestate" into "real estate".
- Default revealMode to "preview" and limit to 5 unless user asks otherwise.
- "unsupported": every requirement in the description that none of the fields above can express
  (for example "recently hired a CMO", "uses a competitor's product", "speaks Spanish"), each in
  a few of the user's own words. Do not force them into keywords. [] when there are none.
- companySize holds one bucket. If the description spans several, pick the closest and add the
  full wording to "unsupported".`;

export async function POST(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL !== 'true') {
    return NextResponse.json({ ok: false, error: 'Feature disabled' }, { status: 404 });
  }

  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateRes = await enforcePersistentRateLimit({
      namespace: 'lead_gen_parse_nl',
      limit: 30,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateRes) return rateRes;

    const workspace = await getActiveWorkspace(supabase, user, request);

    const parsedJson = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 16 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = ParseNlSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid NL filter prompt', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { prompt, platform, limit } = parsed.data;
    const openAiKey = process.env.OPENAI_API_KEY?.trim();
    const model = process.env.OPENAI_LEAD_FILTER_MODEL || 'gpt-6-luna';
    const warnings: string[] = [];
    let rawAiFilters: Record<string, any> | null = null;
    let modelUsed = 'heuristic';

    if (openAiKey) {
      try {
        const res = await emailLlmFetch({ feature: 'leads.search', workspaceId: workspace.id })('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openAiKey}`,
          },
          signal: AbortSignal.timeout(12_000),
          body: JSON.stringify({
            model,
            reasoning_effort: 'none',
            temperature: 0,
            max_completion_tokens: 450,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: NL_SYSTEM_PROMPT },
              { role: 'user', content: prompt },
            ],
          }),
        });

        if (res.ok) {
          const data: any = await res.json();
          const content = data?.choices?.[0]?.message?.content;
          if (typeof content === 'string' && content.trim()) {
            rawAiFilters = JSON.parse(content);
            modelUsed = data?.model || model;
          }
        } else {
          warnings.push(`OpenAI parser returned HTTP ${res.status}; used deterministic fallback.`);
        }
      } catch (err: any) {
        warnings.push(`OpenAI parser fallback (${err?.message || 'timeout'}); used deterministic parser.`);
      }
    } else {
      warnings.push('OPENAI_API_KEY not configured; used deterministic keyword parser.');
    }

    const rawCandidate = rawAiFilters || heuristicParseNl(prompt, limit ?? 5);
    if (limit !== undefined && !rawCandidate.limit) {
      rawCandidate.limit = limit;
    }

    const filters = sanitizeIcpFilters(rawCandidate);
    // sanitize caps one request at 200; a large run keeps the number asked for.
    const askedLimit = Math.min(2000, Math.max(0, Math.floor(Number(rawCandidate.limit) || 0)));
    if (askedLimit > filters.limit) filters.limit = askedLimit;
    const unsupported: string[] = (Array.isArray((rawCandidate as any).unsupported) ? (rawCandidate as any).unsupported : [])
      .filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(0, 8)
      .map((x: string) => x.trim().slice(0, 120));
    const links = buildPreviewLinks(filters, platform);

    if (filters.companyType === 'private' && links.hunter) {
      warnings.push('Hunter Discover maps "private" to "privately held".');
    }

    return NextResponse.json({
      ok: true,
      model: modelUsed,
      filters,
      links,
      warnings,
      unsupported,
    });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'lead_gen',
      action: 'parse_nl',
      fallbackMessage: 'Failed to parse natural-language filters',
      request,
    });
  }
}
