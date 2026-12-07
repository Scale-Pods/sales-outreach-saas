import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { isValidUuid } from '@/lib/email/admin/mask';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';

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
      // 1. Fetch latest daily metrics rollup (compute on-demand if empty)
      let { data: metricsRow } = await opsDb
        .from('platform_daily_metrics')
        .select('*')
        .order('metric_date', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!metricsRow) {
        const { data: refreshed } = await opsDb.rpc('refresh_platform_daily_metrics');
        metricsRow = Array.isArray(refreshed) ? refreshed[0] || null : refreshed || null;
      }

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

      if (isValidUuid(q)) {
        wsQuery = wsQuery.eq('id', q);
      }

      const [wsRes, subsRes, profilesRes, accountsRes] = await Promise.all([
        wsQuery,
        publicDb
          .from('workspace_subscriptions')
          .select('workspace_id, plan_slug, subscription_status, razorpay_subscription_id, current_period_end, cancel_at_cycle_end'),
        publicDb
          .from('workspace_billing_profiles')
          .select('workspace_id, billing_country, credit_balance_paise'),
        publicDb
          .from('email_accounts')
          .select('workspace_id, connection_status, is_active'),
      ]);

      const workspacesRaw = (wsRes.data || []) as any[];
      const ownerIds = workspacesRaw.map((w) => w.owner_id).filter(Boolean);
      const ownerMap = await resolveWorkspaceUsers(ownerIds);

      const subMap = new Map<string, any>((subsRes.data || []).map((s: any) => [s.workspace_id, s]));
      const profileMap = new Map<string, any>(
        (profilesRes.data || []).map((p: any) => [p.workspace_id, p])
      );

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
          };
        })
        .filter((row) => {
          if (!lowerQ) return true;
          return (
            row.name.toLowerCase().includes(lowerQ) ||
            row.id.toLowerCase().includes(lowerQ) ||
            row.owner_email.toLowerCase().includes(lowerQ) ||
            (row.razorpay_subscription_id || '').toLowerCase().includes(lowerQ)
          );
        });

      return {
        result: {
          metrics: metricsRow,
          heartbeats,
          workspaces: directory,
          total_matched: directory.length,
        },
      };
    }
  );
}
