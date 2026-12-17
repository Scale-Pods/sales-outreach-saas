import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { auditableQuery, parseAdminSearch, runAdminSearch, SearchUser } from '@/lib/email/admin/global-search';

export const dynamic = 'force-dynamic';

const USER_PAGE_SIZE = 1000;
const MAX_USER_PAGES = 5;

/** One search box across workspaces, people, mailboxes, campaigns, leads and tickets. Read-only. */
export async function GET(request: NextRequest) {
  const parsed = parseAdminSearch(request.nextUrl.searchParams.get('q'));

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.platform.search',
      reason: `Admin search: ${auditableQuery(parsed)}`,
      req: request,
    },
    async (_opsDb, publicDb) => {
      const listUsers = async (): Promise<SearchUser[]> => {
        const all: SearchUser[] = [];
        for (let page = 1; page <= MAX_USER_PAGES; page++) {
          const { data, error } = await (publicDb as any).auth.admin.listUsers({ page, perPage: USER_PAGE_SIZE });
          if (error) break;
          const users = (data?.users || []) as any[];
          for (const u of users) {
            all.push({ id: u.id, email: u.email || null, created_at: u.created_at || null, user_metadata: u.user_metadata || null });
          }
          if (users.length < USER_PAGE_SIZE) break;
        }
        return all;
      };

      const search = await runAdminSearch(parsed.text, { db: publicDb as any, listUsers });
      return {
        after: {
          kind: search.kind,
          total: search.total,
          counts: Object.fromEntries(Object.entries(search.groups).map(([k, v]) => [k, v.length])),
        },
        result: { search: search as unknown as Record<string, unknown> },
      };
    }
  );
}
