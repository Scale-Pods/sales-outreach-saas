import fs from 'node:fs';
import path from 'node:path';

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnvLocal();

import { createAdminClient } from '../lib/email/supabase/admin';
import { normalizeRecipientEmail } from '../lib/email/notification-recipients';

function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  return `${email.slice(0, Math.min(2, at))}***@${email.slice(at + 1)}`;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const admin = createAdminClient();

  const { data: agents, error } = await admin
    .from('workspace_agents')
    .select('id, workspace_id, name, status, escalation_email')
    .not('escalation_email', 'is', null)
    .order('created_at', { ascending: true });

  if (error) {
    throw new Error(`Failed querying workspace_agents: ${error.message}`);
  }

  const withEmail = (agents || []).filter((a: any) => String(a.escalation_email || '').trim().length > 0);
  console.log(`=== Agent Escalation Recipient Backfill (${apply ? 'APPLY' : 'DRY-RUN'}) ===`);
  console.log(`Found ${withEmail.length} agent(s) with escalation_email.`);

  let created = 0;
  let alreadyExists = 0;

  for (const a of withEmail as any[]) {
    const email = normalizeRecipientEmail(a.escalation_email);
    const { data: existing } = await admin
      .from('notification_recipients')
      .select('id, status')
      .eq('workspace_id', a.workspace_id)
      .eq('scope', 'workspace')
      .ilike('email', email)
      .limit(1)
      .maybeSingle();

    if (existing) {
      alreadyExists++;
      console.log(
        `- [EXISTS:${existing.status}] agent=${a.name} (${a.id}) workspace=${a.workspace_id} email=${maskEmail(email)}`
      );
      continue;
    }

    if (!apply) {
      console.log(
        `- [WOULD_CREATE_PENDING] agent=${a.name} (${a.id}) workspace=${a.workspace_id} email=${maskEmail(email)}`
      );
      continue;
    }

    const { error: insErr } = await admin.from('notification_recipients').insert({
      workspace_id: a.workspace_id,
      scope: 'workspace',
      campaign_id: null,
      email,
      display_name: `${a.name} Escalation`,
      categories: ['positive'],
      status: 'pending',
    });
    if (insErr) {
      console.error(`- [ERROR] agent=${a.id}: ${insErr.message}`);
    } else {
      created++;
      console.log(
        `- [CREATED_PENDING] agent=${a.name} (${a.id}) workspace=${a.workspace_id} email=${maskEmail(email)}`
      );
    }
  }

  console.log(`Summary: total=${withEmail.length}, already_exists=${alreadyExists}, created_pending=${created}`);
}

main().catch((err) => {
  console.error('backfill_agent_escalation_recipients failed:', err);
  process.exit(1);
});
