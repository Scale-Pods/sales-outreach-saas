'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  ArrowLeft,
  Building2,
  ClipboardList,
  LifeBuoy,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import type { PlatformAdminRole } from '@/lib/email/admin/auth';

interface AdminShellProps {
  admin: {
    email: string;
    role: PlatformAdminRole;
    aal: string;
  };
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: '/admin/email', label: 'Ops & Email Workbench', icon: Activity, exact: true },
  { href: '/admin/email/tickets', label: 'Support Tickets', icon: LifeBuoy, exact: false },
  { href: '/admin/email/workspaces', label: 'Workspaces', icon: Building2, exact: false },
  { href: '/admin/email/audit', label: 'Audit Log', icon: ClipboardList, exact: false },
];

export function AdminShell({ admin, children }: AdminShellProps) {
  const pathname = usePathname();
  const [openTicketsCount, setOpenTicketsCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    const loadCount = async () => {
      try {
        const res = await fetch('/api/email/admin/tickets?status=all', { cache: 'no-store' });
        const json = await res.json();
        if (active && res.ok && json.ok) {
          setOpenTicketsCount(Number(json.open_count || 0));
        }
      } catch {}
    };
    loadCount();
    const timer = setInterval(loadCount, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [pathname]);

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-60 shrink-0 bg-[#101013] border-b lg:border-b-0 lg:border-r border-white/[0.08] flex flex-col justify-between">
        <div className="p-4 space-y-6">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-md bg-[#2563EB]/15 border border-blue-500/30 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4 text-blue-400" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100 tracking-tight truncate">
                  ScalePods Ops
                </div>
                <div className="text-[11px] text-zinc-500 truncate">Read-Only Support Plane</div>
              </div>
            </div>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = item.exact
                ? pathname === item.href
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap min-w-0 ${
                    isActive
                      ? 'bg-[#2563EB]/15 text-white border border-blue-500/30'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate flex-1">{item.label}</span>
                  {item.href === '/admin/email/tickets' && openTicketsCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#2563EB] text-[10px] font-semibold text-white tabular-nums shrink-0">
                      {openTicketsCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-white/[0.08] space-y-3 hidden lg:block">
          <div className="bg-[#16161A] border border-white/[0.08] rounded-lg p-3 space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-[11px] font-medium text-zinc-200 truncate">{admin.email}</span>
              <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
                <Lock className="w-2.5 h-2.5" />
                {admin.aal}
              </span>
            </div>
            <div className="text-[11px] font-mono text-zinc-400 truncate">{admin.role}</div>
          </div>

          <Link
            href="/dashboard/email"
            className="flex items-center gap-2 text-xs text-zinc-400 hover:text-zinc-100 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Return to Email App</span>
          </Link>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-12 border-b border-white/[0.08] bg-[#101013]/70 px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="text-xs text-zinc-400 truncate min-w-0">
            Internal Operations & Support Inspector
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-mono text-zinc-400 bg-[#16161A] border border-white/[0.08] rounded px-2 py-0.5">
              PHASE 2 · WORKBENCH
            </span>
          </div>
        </header>
        <main className="flex-1 min-w-0 p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
