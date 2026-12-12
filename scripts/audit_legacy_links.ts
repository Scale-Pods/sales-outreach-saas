#!/usr/bin/env node
/**
 * Read-only audit of existing public.campaign_steps variants in Supabase.
 * Prints href scheme counts and up to 5 sample step IDs per scheme (never mutates DB).
 */
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('AUDIT_SKIPPED: Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(0);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function classifyHrefScheme(rawHref: string): string {
  const h = rawHref.trim();
  if (!h) return 'empty';
  if (/^\{\{/.test(h)) return 'template_variable';
  if (h.startsWith('#')) return 'fragment_hash';
  if (h.startsWith('//')) return 'protocol_relative';
  if (h.startsWith('/')) return 'relative_path';
  const m = h.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (m) return m[1].toLowerCase();
  return 'scheme_less_or_bare_domain';
}

async function main() {
  const { data: steps, error } = await admin
    .from('campaign_steps')
    .select('id, campaign_id, step_order, variants')
    .limit(5000);

  if (error) {
    console.error('AUDIT_ERROR:', error.message);
    process.exit(1);
  }

  const schemeStats = new Map<string, { count: number; sampleStepIds: string[] }>();
  let totalVariants = 0;
  let totalAnchors = 0;

  for (const step of steps || []) {
    const variants = Array.isArray(step.variants) ? step.variants : [];
    for (const v of variants) {
      totalVariants++;
      const body = String(v?.body || '');
      const anchorRe = /<a\b[^>]*href=(["'])(.*?)\1[^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = anchorRe.exec(body)) !== null) {
        totalAnchors++;
        const scheme = classifyHrefScheme(m[2]);
        const bucket = schemeStats.get(scheme) || { count: 0, sampleStepIds: [] };
        bucket.count++;
        if (bucket.sampleStepIds.length < 5 && !bucket.sampleStepIds.includes(step.id)) {
          bucket.sampleStepIds.push(step.id);
        }
        schemeStats.set(scheme, bucket);
      }
    }
  }

  console.log(`Scanned ${steps?.length || 0} campaign_steps (${totalVariants} variants, ${totalAnchors} anchors)`);
  for (const [scheme, info] of Array.from(schemeStats.entries()).sort((a, b) => b[1].count - a[1].count)) {
    console.log(`  scheme=${scheme}: count=${info.count}, sample_step_ids=[${info.sampleStepIds.join(', ')}]`);
  }
}

main().catch((err) => {
  console.error('AUDIT_FAILED:', err);
  process.exit(1);
});
