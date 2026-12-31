import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { isValidUuid } from '@/lib/email/admin/mask';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';
import { fetchAllRows } from '@/lib/email/chunked-supabase';
import { loadFreshRollup } from '@/lib/email/admin/metrics-rollup';
import { loadRevenue } from '@/lib/email/admin/revenue';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get('q') || '').trim();

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.overview.view',
      reason: q ? `Overview search: ${q.slice(0, 80)}` : 'Overview load',
      req: request,
    },
    async (opsDb, publicDb) => {
      // 1. Latest daily metrics rollup, refreshed when it is from an earlier day or over 10 minutes old
      const metricsRow = await loadFreshRollup(opsDb);
      // Revenue comes from what subscriptions pay; the rollup's own figure assumes ₹1 to ₹3 plans.
      const revenue = await loadRevenue(publicDb).catch((e) => {
        console.error('[admin-overview] revenue failed:', e?.message);
        return null;
      });

      // 2. Fetch live worker heartbeats
      const { data: hbRows } = await opsDb
        .from('worker_heartbeats')
        .select('*')
        .order('worker_name', { ascending: true });

      const hbMap = new Map<string, any>((hbRows || []).map((r: any) => [r.worker_name, r]));
      const expectedWorkers = ['dispatch_worker', 'reply_sync', 'cron_tick'];
      const nowTs = Date.now();
      const heartbeats = Array.from(
        new Set([...expectedWorkers, ...(hbRows || []).map((r: any) => r.worker_name)])
      ).map((workerName) => {
        const row = hbMap.get(workerName);
        if (!row) {
          return {
            worker_name: workerName,
            last_seen_at: null,
            status: 'unknown',
            version: null,
            metadata: {},
            health: 'stale' as const,
          };
        }
        const ageMs = nowTs - new Date(row.last_seen_at).getTime();
        const health =
          row.status === 'error'
            ? 'error'
            : ageMs > 30 * 60 * 1000
            ? 'stale'
            : 'healthy';
        return {
          ...row,
          health,
        };
      });

      // 3. Load Workspaces Directory (with owner email, subscription, country, inbox counts)
      let wsQuery = publicDb
        .from('workspaces')
        .select('id, name, owner_id, created_at')
        .order('created_at', { ascending: false })
        .limit(200);

      let mailboxMatchIds = new Set<string>();
      const escapeLike = (v: string) =>
        v.slice(0, 80).replace(/[\\%_]/g, (c) => `\\${c}`).replace(/[,()]/g, ' ');
      if (isValidUuid(q)) {
        wsQuery = wsQuery.eq('id', q);
      } else if (/^sub_[A-Za-z0-9]+$/.test(q)) {
        // Razorpay subscription id
        const { data: subRows } = await publicDb
          .from('workspace_subscriptions')
          .select('workspace_id')
          .eq('razorpay_subscription_id', q)
          .limit(20);
        wsQuery = wsQuery.in('id', (subRows || []).map((r: any) => r.workspace_id).filter(Boolean).concat(['00000000-0000-0000-0000-000000000000']));
      } else if (q.includes('@')) {
        // Owner email is matched below on the newest workspaces. Also find any
        // workspace whose sending mailbox matches, which is what customers quote.
        const { data: inboxRows } = await publicDb
          .from('email_accounts')
          .select('workspace_id')
          .ilike('email', `%${escapeLike(q.toLowerCase())}%`)
          .limit(200);
        mailboxMatchIds = new Set((inboxRows || []).map((r: any) => r.workspace_id).filter(Boolean));
      } else if (q) {
        wsQuery = wsQuery.ilike('name', `%${escapeLike(q)}%`);
      }

      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const [wsRes, errorsRes] = await Promise.all([
        wsQuery,
        opsDb
          .from('error_events')
          .select('id, workspace_id, source, route, status_code, error_code, message, created_at')
          .gte('created_at', since24h)
          .order('created_at', { ascending: false })
          .limit(150),
      ]);

      const loadedWs = ((wsRes.data || []) as any[]).slice();
      const missingMailboxWs = Array.from(mailboxMatchIds).filter((id) => !loadedWs.some((w) => w.id === id));
      if (missingMailboxWs.length > 0) {
        const { data: extra } = await publicDb
          .from('workspaces')
          .select('id, name, owner_id, created_at')
          .in('id', missingMailboxWs);
        loadedWs.push(...((extra || []) as any[]));
      }
      (wsRes as any).data = loadedWs;

      // Only load billing and inbox rows for the workspaces on screen. Reading every
      // row platform-wide was slow and silently cut off at 1,000 rows.
      const wsIds = ((wsRes.data || []) as any[]).map((w) => w.id).filter(Boolean);
      const [subsRes, profilesRes, accountsRes] = wsIds.length
        ? await Promise.all([
            publicDb
              .from('workspace_subscriptions')
              .select('workspace_id, plan_slug, subscription_status, razorpay_subscription_id, current_period_end, cancel_at_cycle_end')
              .in('workspace_id', wsIds),
            publicDb
              .from('workspace_billing_profiles')
              .select('workspace_id, billing_country, credit_balance_paise')
              .in('workspace_id', wsIds),
            fetchAllRows<any>(
              () =>
                publicDb
                  .from('email_accounts')
                  .select('id, workspace_id, connection_status, is_active')
                  .in('workspace_id', wsIds),
              { maxRows: 50_000 }
            ).then((r) => ({ data: r.rows, error: r.error })),
          ])
        : [{ data: [] }, { data: [] }, { data: [] }];

      // Credits: balance per workspace and credits used since the 1st (UTC)
      const creditMonthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
      const [poolRes, usedRes] = wsIds.length
        ? await Promise.all([
            publicDb
              .from('workspace_ai_credits')
              .select('workspace_id, balance, reserved, monthly_allowance')
              .in('workspace_id', wsIds),
            fetchAllRows<any>(
              () =>
                publicDb
                  .from('ai_credit_ledger')
                  .select('id, workspace_id, credits_delta')
                  .in('workspace_id', wsIds)
                  .eq('status', 'settled')
                  .lt('credits_delta', 0)
                  .gte('created_at', creditMonthStart),
              { maxRows: 100_000 }
            ),
          ])
        : [{ data: [] as any[] }, { rows: [] as any[] }];
      const poolMap = new Map<string, any>(((poolRes as any).data || []).map((r: any) => [r.workspace_id, r]));
      const creditsUsedMap = new Map<string, number>();
      for (const r of (usedRes as any).rows || []) {
        creditsUsedMap.set(r.workspace_id, (creditsUsedMap.get(r.workspace_id) || 0) - Number(r.credits_delta || 0));
      }

      const workspacesRaw = (wsRes.data || []) as any[];
      const ownerIds = workspacesRaw.map((w) => w.owner_id).filter(Boolean);
      const ownerMap = await resolveWorkspaceUsers(ownerIds);
      const wsNameMap = new Map<string, string>(workspacesRaw.map((w) => [w.id, w.name]));

      const subMap = new Map<string, any>((subsRes.data || []).map((s: any) => [s.workspace_id, s]));
      const profileMap = new Map<string, any>(
        (profilesRes.data || []).map((p: any) => [p.workspace_id, p])
      );

      const errorStatsMap = new Map<string, { count: number; latestAt: string | null }>();
      for (const ev of (errorsRes.data || []) as any[]) {
        if (!ev.workspace_id) continue;
        const cur = errorStatsMap.get(ev.workspace_id) || { count: 0, latestAt: null };
        cur.count += 1;
        if (!cur.latestAt) cur.latestAt = ev.created_at;
        errorStatsMap.set(ev.workspace_id, cur);
      }

      const inboxStatsMap = new Map<string, { total: number; connected: number; reconnect: number }>();
      for (const acc of (accountsRes.data || []) as any[]) {
        const cur = inboxStatsMap.get(acc.workspace_id) || {
          total: 0,
          connected: 0,
          reconnect: 0,
        };
        cur.total += 1;
        if (acc.connection_status === 'connected' && acc.is_active) cur.connected += 1;
        if (acc.connection_status === 'needs_reconnect') cur.reconnect += 1;
        inboxStatsMap.set(acc.workspace_id, cur);
      }

      const lowerQ = q.toLowerCase();
      const directory = workspacesRaw
        .map((w) => {
          const owner = ownerMap.get(w.owner_id);
          const sub = subMap.get(w.id);
          const bp = profileMap.get(w.id);
          const inboxStats = inboxStatsMap.get(w.id) || {
            total: 0,
            connected: 0,
            reconnect: 0,
          };
          const errStats = errorStatsMap.get(w.id) || { count: 0, latestAt: null };
          return {
            id: w.id,
            name: w.name,
            owner_id: w.owner_id,
            owner_email: owner?.email || '',
            owner_name: owner?.full_name || '',
            created_at: w.created_at,
            plan_slug: sub?.plan_slug || 'free',
            subscription_status: sub?.subscription_status || 'free',
            razorpay_subscription_id: sub?.razorpay_subscription_id || null,
            current_period_end: sub?.current_period_end || null,
            cancel_at_cycle_end: Boolean(sub?.cancel_at_cycle_end),
            billing_country: bp?.billing_country || 'IN',
            inboxes_total: inboxStats.total,
            inboxes_connected: inboxStats.connected,
            inboxes_needs_reconnect: inboxStats.reconnect,
            credits_available: poolMap.has(w.id)
              ? Math.round(Math.max(0, Number(poolMap.get(w.id).balance || 0) - Number(poolMap.get(w.id).reserved || 0)) * 100) / 100
              : null,
            credits_allowance: poolMap.has(w.id) ? Number(poolMap.get(w.id).monthly_allowance || 0) : null,
            credits_used_month: Math.round((creditsUsedMap.get(w.id) || 0) * 100) / 100,
            error_count_24h: errStats.count,
            last_error_at: errStats.latestAt,
          };
        })
        .filter((row) => {
          if (!lowerQ) return true;
          return (
            mailboxMatchIds.has(row.id) ||
            row.name.toLowerCase().includes(lowerQ) ||
            row.id.toLowerCase().includes(lowerQ) ||
            row.owner_email.toLowerCase().includes(lowerQ) ||
            (row.razorpay_subscription_id || '').toLowerCase().includes(lowerQ)
          );
        });

      const recentErrors = ((errorsRes.data || []) as any[]).slice(0, 12).map((ev) => ({
        ...ev,
        workspace_name: ev.workspace_id ? wsNameMap.get(ev.workspace_id) || ev.workspace_id.slice(0, 8) : 'Platform',
      }));

      return {
        result: {
          metrics: metricsRow && {
            ...metricsRow,
            // unknown is shown as unknown, never as the old test-price figure
            ...(revenue || { mrr_inr_paise: null, mrr_usd_cents: null }),
          },
          heartbeats,
          workspaces: directory,
          recent_errors: recentErrors,
          total_matched: directory.length,
        },
      };
    }
  );
}
