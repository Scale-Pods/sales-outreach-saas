import { NextRequest, NextResponse } from 'next/server';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';

export function isWorkspaceOwner(workspace: { owner_id?: string; role?: string }, userId: string): boolean {
  return workspace.owner_id === userId || workspace.role === 'owner';
}

export async function enforceBillingRateLimit(
  namespace: string,
  workspaceId: string,
  request: NextRequest
): Promise<NextResponse | null> {
  return enforcePersistentRateLimit({
    namespace,
    limit: 5,
    windowMs: 60_000,
    userId: workspaceId,
    request,
  });
}
