import { redirect } from 'next/navigation';
import { renderUnsubscribePageHtml } from '@/app/api/email/unsubscribe/route';

export const dynamic = 'force-dynamic';

/**
 * Legacy /unsubscribe?token=... entrypoint.
 * Redirects safely to /api/email/unsubscribe?token=... (which NEVER auto-unsubscribes on GET),
 * or renders an inline confirmation error page when no token is provided.
 */
export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const resolved = await searchParams;
  const token = typeof resolved?.token === 'string' ? resolved.token.trim() : '';

  if (token) {
    redirect(`/api/email/unsubscribe?token=${encodeURIComponent(token)}`);
  }

  return (
    <div
      className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center p-4"
      // Safe static confirmation shell without token
    >
      <main className="w-full max-w-md rounded-2xl border border-white/10 bg-[#101013] p-8 text-center space-y-3">
        <div className="text-xs font-semibold tracking-wider text-zinc-400">ScalePods</div>
        <h1 className="text-lg font-semibold text-white">Invalid unsubscribe link</h1>
        <p className="text-sm text-zinc-400">
          This unsubscribe link is missing a verification token.
        </p>
      </main>
    </div>
  );
}

void renderUnsubscribePageHtml;
