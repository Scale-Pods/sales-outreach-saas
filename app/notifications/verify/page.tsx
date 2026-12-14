import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * Zero-JS public verification landing page.
 * Redirects safely to /api/email/notifications/verify?token=... (strictly read-only on GET),
 * or displays an inline error card when missing a token.
 */
export default async function VerifyNotificationAddressPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const resolved = await searchParams;
  const token = typeof resolved?.token === 'string' ? resolved.token.trim() : '';

  if (token) {
    redirect(`/api/email/notifications/verify?token=${encodeURIComponent(token)}`);
  }

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center p-4">
      <main className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#101013] p-8 text-center space-y-3 shadow-2xl">
        <div className="text-xs font-semibold tracking-wider text-zinc-400">ScalePods</div>
        <h1 className="text-lg font-semibold text-white">Invalid verification link</h1>
        <p className="text-sm text-zinc-400">
          This notification address confirmation link is missing a verification token.
        </p>
      </main>
    </div>
  );
}
