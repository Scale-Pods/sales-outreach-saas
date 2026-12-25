import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  getWorkspaceRole,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import {
  MAX_CAMPAIGN_RECIPIENTS,
  MAX_WORKSPACE_RECIPIENTS,
  normalizeRecipientEmail,
  parsePastedRecipientEmails,
  VALID_NOTIFICATION_CATEGORIES,
  type NotificationCategoryKey,
} from '@/lib/email/notification-recipients';
import { createRecipientVerificationToken } from '@/lib/email/notification-tokens';
import {
  renderRecipientVerificationEmail,
  resolveAlertAppBaseUrl,
} from '@/lib/email/notification-template';
import { sendMailDetailed } from '@/lib/platform/mailer';

export const dynamic = 'force-dynamic';

const CreateRecipientSchema = z.object({
  scope: z.enum(['workspace', 'campaign']).default('workspace'),
  campaign_id: z.string().uuid().nullable().optional(),
  email: z.string().trim().max(254).optional(),
  emails: z.union([z.string().max(4000), z.array(z.string().max(254)).max(25)]).optional(),
  display_name: z.string().trim().max(120).nullable().optional(),
  categories: z
    .array(z.enum(['positive', 'negative', 'ooo', 'all', 'disconnect']))
    .min(1)
    .max(5)
    .optional(),
});

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const role = await getWorkspaceRole(supabase, workspace, user.id);

    const scopeParam = request.nextUrl.searchParams.get('scope');
    const campaignIdParam = request.nextUrl.searchParams.get('campaignId')?.trim() || null;
    const includeWorkspace = request.nextUrl.searchParams.get('includeWorkspace') === '1';
    const includeCustomCampaigns = request.nextUrl.searchParams.get('includeCustomCampaigns') === '1';

    const admin = createAdminClient();
    const cols =
      'id, workspace_id, scope, campaign_id, email, display_name, categories, status, verification_sent_at, verified_at, unsubscribed_at, consecutive_failures, last_error, created_at';
    let query = admin
      .from('notification_recipients')
      .select(cols)
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: true });

    if (scopeParam === 'workspace' || scopeParam === 'campaign') {
      query = query.eq('scope', scopeParam);
    }
    if (campaignIdParam) {
      query = query.eq('campaign_id', campaignIdParam);
    }

    const { data, error } = await query;
    if (error) {
      if ((error as { code?: string }).code === '42P01') {
        return NextResponse.json({
          success: true,
          table_ready: false,
          recipients: [],
          workspace_recipients: includeWorkspace ? [] : undefined,
          custom_campaigns: includeCustomCampaigns ? [] : undefined,
          owner_email: normalizeRecipientEmail(user.email || ''),
          limits: {
            workspace: MAX_WORKSPACE_RECIPIENTS,
            campaign: MAX_CAMPAIGN_RECIPIENTS,
          },
          role,
        });
      }
      return safeApiError(error, {
        service: 'notifications:recipients',
        action: 'list',
        fallbackMessage: 'Failed to load notification recipients',
        request,
      });
    }

    let workspaceRecipients: any[] | undefined;
    if (includeWorkspace && scopeParam === 'campaign') {
      const { data: wsData } = await admin
        .from('notification_recipients')
        .select(cols)
        .eq('workspace_id', workspace.id)
        .eq('scope', 'workspace')
        .order('created_at', { ascending: true });
      workspaceRecipients = wsData || [];
    }

    let customCampaigns:
      | Array<{ id: string; name: string; notification_routing: string; recipient_count: number }>
      | undefined;
    if (includeCustomCampaigns) {
      const { data: campRows } = await admin
        .from('campaigns')
        .select('id, name, notification_routing')
        .eq('workspace_id', workspace.id)
        .in('notification_routing', ['add', 'override'])
        .order('updated_at', { ascending: false })
        .limit(25);

      if (Array.isArray(campRows) && campRows.length > 0) {
        const campIds = campRows.map((c: any) => c.id);
        const { data: campRecs } = await admin
          .from('notification_recipients')
          .select('campaign_id, status, unsubscribed_at')
          .eq('workspace_id', workspace.id)
          .eq('scope', 'campaign')
          .in('campaign_id', campIds);

        const counts = new Map<string, number>();
        for (const r of campRecs || []) {
          if (r.campaign_id && r.status === 'verified' && !r.unsubscribed_at) {
            counts.set(r.campaign_id, (counts.get(r.campaign_id) || 0) + 1);
          }
        }
        customCampaigns = campRows.map((c: any) => ({
          id: c.id,
          name: c.name || 'Untitled Campaign',
          notification_routing: c.notification_routing || 'inherit',
          recipient_count: counts.get(c.id) || 0,
        }));
      } else {
        customCampaigns = [];
      }
    }

    return NextResponse.json({
      success: true,
      table_ready: true,
      recipients: data || [],
      ...(includeWorkspace ? { workspace_recipients: workspaceRecipients || [] } : {}),
      ...(includeCustomCampaigns ? { custom_campaigns: customCampaigns || [] } : {}),
      owner_email: normalizeRecipientEmail(user.email || ''),
      limits: {
        workspace: MAX_WORKSPACE_RECIPIENTS,
        campaign: MAX_CAMPAIGN_RECIPIENTS,
      },
      role,
    });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'notifications:recipients',
      action: 'get_error',
      fallbackMessage: 'Failed to load notification recipients',
      request,
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'notification_recipients_write',
      limit: 30,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedJson = await readBoundedJson<unknown>(request, { input: {}, maxBytes: 32 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = CreateRecipientSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid recipient payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { scope, campaign_id: campaignId = null, email, emails, display_name: displayName } = parsed.data;
    const defaultCats: NotificationCategoryKey[] =
      scope === 'workspace' ? ['positive', 'disconnect'] : ['positive'];
    const categories: NotificationCategoryKey[] =
      parsed.data.categories && parsed.data.categories.length > 0
        ? Array.from(new Set(parsed.data.categories))
        : defaultCats;

    const admin = createAdminClient();

    if (scope === 'workspace') {
      await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin'],
        'Only workspace owners or admins can manage workspace notification recipients'
      );
      if (campaignId) {
        return NextResponse.json(
          { success: false, error: 'campaign_id must be omitted for workspace-scoped recipients' },
          { status: 400 }
        );
      }
    } else {
      await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin', 'member'],
        'Campaign edit permission required to manage campaign notification recipients'
      );
      if (!campaignId) {
        return NextResponse.json(
          { success: false, error: 'campaign_id is required for campaign-scoped recipients' },
          { status: 400 }
        );
      }
      const { data: camp } = await admin
        .from('campaigns')
        .select('id')
        .eq('id', campaignId)
        .eq('workspace_id', workspace.id)
        .maybeSingle();
      if (!camp) {
        return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
      }
    }

    const rawEntries = emails !== undefined ? emails : email || '';
    const parsedEntries = parsePastedRecipientEmails(rawEntries);
    if (parsedEntries.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Provide at least one valid email address.' },
        { status: 400 }
      );
    }

    // Enforce per-scope cap cleanly
    let existingQuery = admin
      .from('notification_recipients')
      .select('id, email')
      .eq('workspace_id', workspace.id)
      .eq('scope', scope);
    existingQuery =
      scope === 'campaign' && campaignId
        ? existingQuery.eq('campaign_id', campaignId)
        : existingQuery.is('campaign_id', null);

    const { data: existingRows, error: existingErr } = await existingQuery;
    if (existingErr) {
      return safeApiError(existingErr, {
        service: 'notifications:recipients',
        action: 'count_existing',
        fallbackMessage: 'Failed checking existing recipients',
        request,
      });
    }

    const existingEmails = new Set(
      (existingRows || []).map((r: any) => normalizeRecipientEmail(r.email))
    );
    const maxCap = scope === 'workspace' ? MAX_WORKSPACE_RECIPIENTS : MAX_CAMPAIGN_RECIPIENTS;
    const netNewEntries = parsedEntries.filter((entry) => !existingEmails.has(entry.email));

    if (netNewEntries.length === 0) {
      return NextResponse.json(
        { success: false, error: 'All provided email addresses are already added.' },
        { status: 409 }
      );
    }

    if (existingEmails.size + netNewEntries.length > maxCap) {
      return NextResponse.json(
        {
          success: false,
          error: `Limit exceeded: maximum ${maxCap} recipients allowed for ${scope} scope.`,
        },
        { status: 400 }
      );
    }

    const ownerLoginEmail = normalizeRecipientEmail(user.email || '');
    const nowIso = new Date().toISOString();
    const created: any[] = [];
    const verificationErrors: string[] = [];

    for (const entry of netNewEntries) {
      const isOwnerSelf = Boolean(ownerLoginEmail && entry.email === ownerLoginEmail);
      const { data: inserted, error: insErr } = await admin
        .from('notification_recipients')
        .insert({
          workspace_id: workspace.id,
          scope,
          campaign_id: scope === 'campaign' ? campaignId : null,
          email: entry.email,
          display_name: entry.display_name || (parsedEntries.length === 1 ? displayName || null : null),
          categories: categories.filter((c) => VALID_NOTIFICATION_CATEGORIES.includes(c)),
          status: isOwnerSelf ? 'verified' : 'pending',
          verified_at: isOwnerSelf ? nowIso : null,
          created_by: user.id,
        })
        .select(
          'id, workspace_id, scope, campaign_id, email, display_name, categories, status, verification_sent_at, verified_at, unsubscribed_at, consecutive_failures, created_at'
        )
        .single();

      if (insErr || !inserted) {
        return safeApiError(insErr, {
          service: 'notifications:recipients',
          action: 'insert',
          fallbackMessage: 'Failed saving recipient',
          request,
        });
      }

      if (!isOwnerSelf) {
        try {
          const { token, tokenHash } = createRecipientVerificationToken({
            recipientId: inserted.id,
            workspaceId: workspace.id,
            email: entry.email,
          });
          await admin
            .from('notification_recipients')
            .update({
              verification_token_hash: tokenHash,
              verification_sent_at: nowIso,
            })
            .eq('id', inserted.id);

          const baseUrl = resolveAlertAppBaseUrl();
          const verifyUrl = `${baseUrl}/api/email/notifications/verify?token=${encodeURIComponent(token)}`;
          const emailContent = renderRecipientVerificationEmail({
            recipientEmail: entry.email,
            workspaceName: workspace.name || 'ScalePods Workspace',
            verifyUrl,
          });

          const mailRes = await sendMailDetailed({
            to: entry.email,
            fromName: 'ScalePods',
            subject: emailContent.subject,
            html: emailContent.html,
            text: emailContent.text,
            purpose: 'verification',
          });

          if (!mailRes.ok) {
            verificationErrors.push(`${entry.email}: ${mailRes.error || 'send failed'}`);
          } else {
            inserted.verification_sent_at = nowIso;
          }
        } catch (vErr: any) {
          verificationErrors.push(`${entry.email}: ${vErr?.message || 'verification error'}`);
        }
      }

      created.push(inserted);
    }

    // Mark workspace migrated so deleting all recipients later never resurrects legacy alerts
    await admin
      .from('workspaces')
      .update({ migrated_to_recipients_at: new Date().toISOString() })
      .eq('id', workspace.id)
      .is('migrated_to_recipients_at', null);

    return NextResponse.json(
      {
        success: true,
        recipients: created,
        verification_warnings: verificationErrors.length > 0 ? verificationErrors : undefined,
      },
      { status: 201 }
    );
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'notifications:recipients',
      action: 'post_error',
      fallbackMessage: 'Failed adding notification recipients',
      request,
    });
  }
}
