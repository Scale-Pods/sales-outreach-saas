import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.metrics.refresh',
      reason: 'Manual rollup refresh from /admin overview',
      req: request,
    },
    async (opsDb) => {
      const { data: beforeRow } = await opsDb
        .from('platform_daily_metrics')
        .select('*')
        .order('metric_date', { ascending: false })
        .limit(1)
        .maybeSingle();

      const { data: refreshed, error: rpcErr } = await opsDb.rpc('refresh_platform_daily_metrics');
      if (rpcErr) {
        throw new Error(`Metrics rollup refresh failed: ${rpcErr.message}`);
      }

      const afterRow = Array.isArray(refreshed) ? refreshed[0] || null : refreshed || null;

      return {
        before: beforeRow || null,
        after: afterRow,
        result: {
          metrics: afterRow,
        },
      };
    }
  );
}
