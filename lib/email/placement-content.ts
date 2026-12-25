/** The email a placement test sends: a campaign's first email as a lead would get it, or typed text. */
import { applyUnsubscribeBodyAndFooter, buildUnsubscribeUrl, flattenHtmlForPlainText } from './unsubscribe';
import { renderSafeEmailTemplate } from './body-composer';
import { resolveTouchTrackingFlags } from './esp-matcher';
import { MailInputError } from './mail-extras';

export async function placementContent(
  admin: any,
  opts: { workspaceId: string; baseUrl: string; sender: any; toEmail: string; campaignId?: string; subject?: string; text?: string }
): Promise<{ subject: string; body: string; isHtml: boolean }> {
  if (!opts.campaignId) {
    const subject = String(opts.subject || '').trim().slice(0, 200);
    const text = String(opts.text || '').trim().slice(0, 20_000);
    if (!subject || !text) throw new MailInputError('Write a subject and a message to test with.');
    return { subject, body: text, isHtml: false };
  }

  const [{ data: campaign }, { data: step }, { data: ws }] = await Promise.all([
    admin.from('campaigns').select('*').eq('id', opts.campaignId).eq('workspace_id', opts.workspaceId).maybeSingle(),
    admin
      .from('campaign_steps')
      .select('step_order, text_only, variants')
      .eq('campaign_id', opts.campaignId)
      .eq('workspace_id', opts.workspaceId)
      .order('step_order', { ascending: true })
      .limit(1)
      .maybeSingle(),
    admin.from('workspaces').select('physical_address').eq('id', opts.workspaceId).maybeSingle(),
  ]);
  const variant = step?.variants?.[0];
  if (!campaign || !variant?.body) throw new MailInputError('That campaign has no first email written yet.');

  const physicalAddress = String(ws?.physical_address || '').trim();
  const unsubscribeUrl = buildUnsubscribeUrl(opts.baseUrl, {
    workspaceId: opts.workspaceId,
    email: opts.toEmail,
    campaignId: campaign.id,
    isTest: true,
  });
  let { subject, body } = renderSafeEmailTemplate({
    subjectTemplate: variant.subject || campaign.name,
    bodyTemplate: variant.body,
    lead: { email: opts.toEmail, first_name: 'Alex', last_name: 'Rider', company: 'Acme', job_title: 'Founder' },
    sender: { ...opts.sender, physical_address: physicalAddress },
    unsubscribeUrl,
  });
  const flags = resolveTouchTrackingFlags({
    stepOrder: 1,
    stepTextOnly: step.text_only,
    campaignTextOnlyFirstTouch: campaign.text_only_first_touch,
    campaignTrackOpens: false,
    campaignTrackClicks: false,
  });
  if (flags.isPlaintext) {
    body = flattenHtmlForPlainText(body)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(p|div)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '');
  } else if (!/<(p|div|table|ul|ol|blockquote|h[1-6])\b/i.test(body)) {
    body = body.replace(/(<br\s*\/?>)?\r?\n/gi, (_m, br) => (br ? `${br}\n` : '<br />\n'));
  }
  body = applyUnsubscribeBodyAndFooter({
    body,
    isHtml: !flags.isPlaintext,
    unsubscribeUrl,
    shouldAppendFallbackFooter:
      campaign.insert_unsubscribe_header !== false && campaign.append_unsubscribe_footer !== false,
    physicalAddress,
    includePhysicalAddress: Boolean(campaign.include_physical_address),
  });
  return { subject, body, isHtml: !flags.isPlaintext };
}
