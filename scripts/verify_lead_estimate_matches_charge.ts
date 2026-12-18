import { estimateRunCredits } from '../lib/lead-gen/pricing';
import { leadRevealCredits } from '../lib/lead-gen/credit-charge';
import type { LeadGenProviderId, NormalizedLead, RevealMode } from '../lib/lead-gen/types';

function makeLead(
  provider: LeadGenProviderId,
  opts: { email?: string; phone?: string | null; obfuscated?: boolean } = {}
): Partial<NormalizedLead> {
  return {
    source_provider: provider,
    enriched_by: opts.email || opts.phone ? provider : null,
    email: opts.email || '',
    phone: opts.phone ?? null,
    is_obfuscated_contact: Boolean(opts.obfuscated),
  };
}

const PROVIDERS: Array<'apollo' | 'hunter' | 'pdl' | 'prospeo'> = ['apollo', 'hunter', 'pdl', 'prospeo'];
const MODES: RevealMode[] = ['preview', 'email_only', 'phone_only', 'email_and_phone'];

let failed = 0;

for (const provider of PROVIDERS) {
  for (const mode of MODES) {
    const est = estimateRunCredits([provider], mode, 1);

    // Build the matching before/after lead for 1 reveal in `mode`
    const before = makeLead(provider, { obfuscated: true });
    let expectedCharge = 0;
    if (mode === 'preview') {
      expectedCharge = 0;
    } else if (mode === 'email_only') {
      expectedCharge = leadRevealCredits(makeLead(provider, { email: 'test@example.com' }), before);
    } else if (mode === 'phone_only') {
      if (provider === 'hunter') {
        // Hunter doesn't support phone_only -> skipped, estimate.max === 0
        expectedCharge = 0;
      } else {
        expectedCharge = leadRevealCredits(makeLead(provider, { phone: '+14155550100' }), before);
      }
    } else if (mode === 'email_and_phone') {
      if (provider === 'hunter') {
        expectedCharge = leadRevealCredits(makeLead(provider, { email: 'test@example.com' }), before);
      } else {
        expectedCharge = leadRevealCredits(
          makeLead(provider, { email: 'test@example.com', phone: '+14155550100' }),
          before
        );
      }
    }

    const pass = est.max === expectedCharge;
    console.log(
      `[${pass ? 'PASS' : 'FAIL'}] ${provider} / ${mode}: estimate.max=${est.max}, leadRevealCredits=${expectedCharge}`
    );
    if (!pass) failed++;
  }
}

// Prospeo sends the email back with a mobile, at the mobile price. A phone-only reveal that also
// returns an email must cost what the estimate showed, not email + phone on top.
{
  const before = makeLead('prospeo', { obfuscated: true });
  const after = makeLead('prospeo', { email: 'test@example.com', phone: '+14155550100' });
  const charge = leadRevealCredits(after, before);
  for (const mode of ['phone_only', 'email_and_phone'] as RevealMode[]) {
    const est = estimateRunCredits(['prospeo'], mode, 1);
    const pass = est.max === charge;
    console.log(`[${pass ? 'PASS' : 'FAIL'}] prospeo / ${mode} with email returned too: estimate.max=${est.max}, charge=${charge}`);
    if (!pass) failed++;
  }
  // The email is still charged when it comes alone, and the phone when the email was already known.
  const emailOnly = leadRevealCredits(makeLead('prospeo', { email: 'test@example.com' }), before);
  const phoneAfterEmail = leadRevealCredits(after, makeLead('prospeo', { email: 'test@example.com' }));
  const okEmail = emailOnly === estimateRunCredits(['prospeo'], 'email_only', 1).max;
  const okPhone = phoneAfterEmail === estimateRunCredits(['prospeo'], 'phone_only', 1).max;
  console.log(`[${okEmail ? 'PASS' : 'FAIL'}] prospeo email alone charged ${emailOnly}`);
  console.log(`[${okPhone ? 'PASS' : 'FAIL'}] prospeo phone after a known email charged ${phoneAfterEmail}`);
  if (!okEmail) failed++;
  if (!okPhone) failed++;
}

if (failed > 0) {
  process.exit(1);
}
console.log('ALL_ESTIMATE_MATCH_CHARGE_CHECKS_PASS');
