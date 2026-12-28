/** The draft outreach (email, WhatsApp or both) the sidebar assistant can propose. */
import { z } from 'zod';
import { db, eq } from '@/lib/supabase/admin';
import { OutreachInput } from '@/lib/outreach/outreach';
import { isNotSetUp } from '@/lib/outreach/store';
import { normalizeTemplateVariables } from '@/lib/email/spintax';
import { AudienceSpec, resolveAudience } from './audience';
import { fitSteps, salesTemplates } from './templates';
import { proposal, refuse, staged } from './card';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const OutreachArgs = z.object({
  name: z.string().trim().min(1).max(120),
  audience: AudienceSpec,
  email: z
    .object({
      inboxes: z.array(z.string()).max(50).optional(),
      steps: z.array(z.object({ day: z.number().int().min(1).max(90), subject: z.string().max(300).default(''), body: z.string().trim().min(1).max(20_000) })).min(1).max(10),
    })
    .optional(),
  whatsapp: z
    .object({
      steps: z.array(z.object({ day: z.number().int().min(1).max(90), template: z.string().min(1), language: z.string().optional(), params: z.array(z.string().max(2000)).max(60).optional() })).min(1).max(10),
    })
    .optional(),
  timezone: z.string().max(64).optional(),
  send_days: z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).min(1).optional(),
  send_window_start: z.string().regex(HHMM).optional(),
  send_window_end: z.string().regex(HHMM).optional(),
});

const forwards = (days: number[]) => days.every((d, i) => i === 0 || d > days[i - 1]);

export async function proposeOutreach(workspaceId: string, rawArgs: unknown) {
  const args = OutreachArgs.safeParse(rawArgs);
  if (!args.success) return refuse(`The outreach isn't complete: ${args.error.issues[0]?.path.join('.')}: ${args.error.issues[0]?.message}`);
  const a = args.data;
  if (!a.email && !a.whatsapp) return refuse('Say whether it goes on email, WhatsApp or both.');
  try {
    await db.get(`outreaches?workspace_id=${eq(workspaceId)}&select=id&limit=1`);
  } catch (e) {
    if (isNotSetUp(e, 'outreach')) return refuse("Outreach isn't set up in this database yet.");
    throw e;
  }
  if ((a.email && !forwards(a.email.steps.map((s) => s.day))) || (a.whatsapp && !forwards(a.whatsapp.steps.map((s) => s.day)))) {
    return refuse('Each follow-up needs a later day than the message before it.');
  }
  if (a.email && !a.email.steps[0].subject.trim()) return refuse('The first email needs a subject.');

  let accounts: { id: string; email: string }[] = [];
  if (a.email) {
    const all = await db.get<{ id: string; email: string; is_active: boolean | null }[]>(`email_accounts?workspace_id=${eq(workspaceId)}&select=id,email,is_active&order=email.asc&limit=200`);
    const wanted = (a.email.inboxes ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean);
    accounts = wanted.length ? all.filter((x) => wanted.includes(x.id) || wanted.includes(x.email.toLowerCase())) : all.filter((x) => x.is_active !== false);
    if (wanted.length && accounts.length !== wanted.length) return refuse(`Not every one of those inboxes is connected. Connected: ${all.map((x) => x.email).join(', ') || 'none'}.`);
    if (!accounts.length) return refuse('No inbox is connected and active. Connect one in Email accounts first.');
  }

  let wa: ReturnType<typeof fitSteps> | null = null;
  if (a.whatsapp) {
    wa = fitSteps(await salesTemplates(workspaceId), a.whatsapp.steps);
    if ('error' in wa) return refuse(wa.error);
  }
  const audience = await resolveAudience(workspaceId, a.audience);
  if ('error' in audience) return refuse(audience.error);
  if (a.email && !audience.withEmail && !(a.whatsapp && audience.withPhone)) return refuse(`${audience.label} has nobody who can be reached this way.`);
  if (!a.email && !audience.withPhone) return refuse(`${audience.label} has nobody with a WhatsApp number.`);

  const emailSteps = a.email?.steps.map((s) => ({ day: s.day, subject: normalizeTemplateVariables(s.subject), body: normalizeTemplateVariables(s.body) }));
  const input = {
    name: a.name,
    timezone: a.timezone ?? 'Asia/Kolkata',
    send_days: a.send_days ?? ['mon', 'tue', 'wed', 'thu', 'fri'],
    send_window_start: a.send_window_start ?? '10:00',
    send_window_end: a.send_window_end ?? '18:00',
    ...(emailSteps ? { email: { account_ids: accounts.map((x) => x.id), steps: emailSteps } } : {}),
    ...(wa && !('error' in wa) && a.whatsapp ? { whatsapp: { steps: wa.steps.map((s, i) => ({ day: a.whatsapp!.steps[i].day, template: s.template, language: s.language, params: s.params })) } } : {}),
    rules: { daily_limit: 1, whatsapp_if_email_unopened: false },
  };
  const checked = OutreachInput.safeParse({ ...input, lead_ids: audience.ids.slice(0, 1) });
  if (!checked.success) return refuse(checked.error.issues[0]?.message || 'Check the outreach details.');

  const warnings = wa && !('error' in wa) ? [...wa.warnings] : [];
  if (audience.more) warnings.push('Only the first 5,000 leads are added.');
  const channels = [a.email ? 'email' : '', a.whatsapp ? 'WhatsApp' : ''].filter(Boolean).join(' and ');
  return staged(
    proposal({
      channel: 'outreach',
      action_name: 'create_outreach_draft',
      title: `New outreach on ${channels}: ${a.name}`,
      payload: {
        input,
        audience: a.audience,
        card: {
          facts: [
            { label: 'Goes to', value: `${audience.label}: ${audience.ids.length} leads (${audience.withEmail} with email, ${audience.withPhone} with a WhatsApp number)` },
            ...(a.email ? [{ label: 'From', value: accounts.map((x) => x.email).join(', ') }] : []),
            { label: 'Sends on', value: `${input.send_days.join(', ')}, ${input.send_window_start} to ${input.send_window_end} (${input.timezone})` },
            { label: 'Rules', value: 'A reply or opt-out on either channel stops the rest. One message a person a day.' },
            { label: 'Saved as', value: 'Draft' },
          ],
          messages: [
            ...(emailSteps ?? []).map((s) => ({ heading: `Day ${s.day} · email${s.subject ? ` · ${s.subject}` : ''}`, body: s.body })),
            ...(wa && !('error' in wa) && a.whatsapp ? wa.steps.map((s, i) => ({ heading: `Day ${a.whatsapp!.steps[i].day} · WhatsApp · ${s.template}`, body: s.preview })) : []),
          ],
          warnings,
          note: 'Saves a draft. Nothing is sent until you press Start on the outreach.',
          result_route: '/dashboard/outreach',
          result_label: 'Open Outreach',
        },
      },
    }),
  );
}
