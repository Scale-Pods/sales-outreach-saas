import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { AdminAuthError, requirePlatformAdmin } from '@/lib/email/admin/auth';
import { AdminMfaGate } from '@/components/email/admin/AdminMfaGate';
import { AdminShell } from '@/components/email/admin/AdminShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'ScalePods Ops Console',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  try {
    const admin = await requirePlatformAdmin('workspace.inspect');
    return (
      <AdminShell
        admin={{
          email: admin.email,
          role: admin.role,
          aal: admin.aal,
        }}
      >
        {children}
      </AdminShell>
    );
  } catch (err) {
    if (err instanceof AdminAuthError) {
      if (err.statusCode === 401) {
        const cookieStore = await cookies();
        const hasAuthToken = Boolean(cookieStore.get('auth_token')?.value);
        const triedRecently = cookieStore.get('sp_email_session_tried')?.value === '1';
        if (hasAuthToken && !triedRecently) {
          redirect('/api/auth/email-session?next=%2Fadmin%2Femail');
        }
        redirect('/?next=%2Fadmin%2Femail');
      }
      if (err.code === 'MFA_REQUIRED') {
        return <AdminMfaGate mode="mfa_required" errorMessage={err.message} />;
      }
      if (err.code === 'STEP_UP_MFA_REQUIRED') {
        return <AdminMfaGate mode="step_up_required" errorMessage={err.message} />;
      }
      return <AdminMfaGate mode="forbidden" errorMessage={err.message} />;
    }
    return (
      <AdminMfaGate
        mode="forbidden"
        errorMessage={err instanceof Error ? err.message : 'Unable to verify admin session'}
      />
    );
  }
}
