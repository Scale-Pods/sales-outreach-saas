import { NextRequest, NextResponse } from 'next/server';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { requirePublicApiKey } from '@/lib/email/public-api';
import { importLeadsIntoWorkspace } from '@/lib/email/lead-import-core';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** Most leads one POST may carry. */
const API_LEADS_PER_REQUEST = 1000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const LEAD_COLUMNS =
  'id, email, first_name, last_name, company, phone, job_title, website, custom_variables, verification_status, created_at';

/**
 * GET /api/v1/leads?limit=50&page=1&email=ava@example.com
 * Needs the leads:read permission. Newest leads first.
 */
export async function GET(request: NextRequest) {
  try {
    const gate = await requirePublicApiKey(request, 'leads:read', 'leads_get');
    if (!gate.ok) return gate.response;
    const { admin, workspaceId } = gate.ctx;

    const params = new URL(request.url).searchParams;
    const rawLimit = Number(params.get('limit') || 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 100) : 50;
    const rawPage = Number(params.get('page') || 1);
    const page = Number.isFinite(rawPage) ? Math.min(Math.max(1, Math.floor(rawPage)), 10_000) : 1;
    const offset = (page - 1) * limit;

    let query = admin
      .from('leads')
      .select(LEAD_COLUMNS, { count: 'exact' })
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);
    const email = (params.get('email') || '').trim().toLowerCase();
    if (email) query = query.eq('email', email);

    const { data, error, count } = await query;
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    const total = typeof count === 'number' ? count : (data || []).length;
    return NextResponse.json({
      success: true,
      data: data || [],
      pagination: { page, limit, total, has_more: offset + (data || []).length < total },
    });
  } catch (err) {
    return safeApiError(err, { service: 'api_v1', action: 'leads_get', fallbackMessage: 'Failed to list leads', request });
  }
}

/**
 * POST /api/v1/leads with one lead { "email": ..., "first_name": ... }
 * or many { "leads": [ ... ] } (up to 1,000). Needs the leads:write permission.
 * An email that's already stored updates that lead; empty fields don't blank stored ones.
 */
export async function POST(request: NextRequest) {
  try {
    const gate = await requirePublicApiKey(request, 'leads:write', 'leads_post');
    if (!gate.ok) return gate.response;
    const { admin, workspaceId, keyId } = gate.ctx;

    const parsed = await readBoundedJson<Record<string, any>>(request, { maxBytes: MAX_BODY_BYTES });
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const rawLeads: any[] | null = Array.isArray(body?.leads)
      ? body.leads
      : body && typeof body === 'object' && !Array.isArray(body) && 'email' in body
        ? [body]
        : null;
    if (!rawLeads) {
      return NextResponse.json(
        { success: false, error: 'Send one lead with an "email" field, or { "leads": [ ... ] }.' },
        { status: 400 }
      );
    }
    if (rawLeads.length === 0) {
      return NextResponse.json({ success: false, error: 'The "leads" list is empty.' }, { status: 400 });
    }
    if (rawLeads.length > API_LEADS_PER_REQUEST) {
      return NextResponse.json(
        { success: false, error: `Send up to ${API_LEADS_PER_REQUEST} leads per request.` },
        { status: 400 }
      );
    }

    const outcome = await importLeadsIntoWorkspace(admin, workspaceId, rawLeads);
    if (outcome.status !== 200) {
      const { success: _s, ...rest } = outcome.body;
      return NextResponse.json({ success: false, ...rest }, { status: outcome.status === 400 && rest.code === 'LEAD_QUOTA_EXCEEDED' ? 403 : outcome.status });
    }

    const r = outcome.body;
    await recordWorkspaceAuditLog({
      workspaceId,
      activityType: 'api.leads_imported',
      request,
      apiKeyId: keyId,
      affectedCount: Array.isArray(r.leadIds) ? r.leadIds.length : null,
      details: { new_leads: r.imported, updated: r.duplicates, skipped_blocked: r.blocked_dnc, invalid: r.invalid },
    });

    return NextResponse.json({
      success: true,
      created: r.imported,
      updated: r.duplicates,
      skipped_blocked: r.blocked_dnc,
      invalid: r.invalid,
      lead_ids: r.leadIds,
    });
  } catch (err) {
    return safeApiError(err, { service: 'api_v1', action: 'leads_post', fallbackMessage: 'Failed to add leads', request });
  }
}
