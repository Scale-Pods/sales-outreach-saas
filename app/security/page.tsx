import React from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  Lock,
  Globe,
  KeyRound,
  Database,
  ShieldAlert,
  ArrowLeft,
  Server,
  ExternalLink,
} from 'lucide-react';

export const metadata = {
  title: 'Trust & Security Center | ScalePods Outreach',
  description:
    'SOC 2-aligned security architecture, encryption standards, Google Workspace OAuth model, and subprocessor directory for ScalePods Outreach.',
};

const SUBPROCESSORS = [
  {
    name: 'Supabase (Postgres & Auth)',
    purpose: 'Multi-tenant database hosting, Row-Level Security (RLS), authentication & TOTP MFA',
    region: 'United States / Cloud',
  },
  {
    name: 'Google Cloud / Microsoft Azure',
    purpose: 'User-authorized Gmail API & Microsoft OAuth email transport and reply synchronization',
    region: 'Global',
  },
  {
    name: 'OpenAI / Google Gemini',
    purpose: 'Optional AI Reply Copilot classification and draft generation (disabled unless configured)',
    region: 'United States',
  },
  {
    name: 'Hosting & Edge DNS Provider',
    purpose: 'Application compute, TLS termination, and custom CNAME tracking domain routing',
    region: 'Global Edge',
  },
];

export default function SecurityCenterPage() {
  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100">
      <header className="border-b border-[#27272A] bg-[#09090B]/90 sticky top-0 z-10 backdrop-blur">
        <div className="max-w-5xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-[#18181B] border border-white/[0.1] flex items-center justify-center overflow-hidden">
              <img src="/brand/scalepods-icon.png" alt="ScalePods" className="w-6 h-6 object-contain" />
            </div>
            <span className="text-sm font-semibold text-white tracking-tight">ScalePods Trust & Security Center</span>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <Link
              href="/privacy-center"
              className="text-zinc-400 hover:text-white transition-colors"
            >
              Privacy & Opt-Out Center
            </Link>
            <Link
              href="/dashboard/email"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111113] border border-[#27272A] hover:border-zinc-600 text-zinc-200 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Sign In
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-10 space-y-10">
        {/* Hero */}
        <section className="rounded-xl border border-[#27272A] bg-[#111113] p-6 sm:p-8 space-y-3">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-300 text-[11px] font-medium">
            <ShieldCheck className="w-3.5 h-3.5" />
            SOC 2-Aligned Security Architecture
          </div>
          <h1 className="text-2xl font-semibold text-white tracking-tight">
            Security, Encryption & Data Protection at ScalePods
          </h1>
          <p className="text-sm text-zinc-400 max-w-3xl leading-relaxed">
            ScalePods Outreach is engineered around defense-in-depth controls for sensitive mailbox credentials,
            OAuth tokens, and prospect data. Below is a transparent summary of the technical controls actually
            enforced in production—described accurately without unverified certification claims.
          </p>
        </section>

        {/* Controls Grid */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#27272A] bg-[#111113] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Lock className="w-4 h-4 text-blue-400" />
              Encryption at Rest (AES-256-GCM Vault)
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Every OAuth access/refresh token, Google App Password, and custom SMTP/IMAP credential is encrypted
              before database storage using <strong className="text-zinc-200">AES-256-GCM</strong> authenticated
              encryption with a server-side 32-byte <code className="text-zinc-300 font-mono">ENCRYPTION_KEY</code>,
              a unique cryptographically random 12-byte IV per record, a 16-byte GCM authentication tag, and
              versioned key metadata (<code className="text-zinc-300 font-mono">key_version</code>). Encrypted
              secrets are never returned in client API responses.
            </p>
          </div>

          <div className="rounded-xl border border-[#27272A] bg-[#111113] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Globe className="w-4 h-4 text-emerald-400" />
              Encryption in Transit & HTTP Hardening
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              All traffic is protected with TLS/HTTPS and enforced HTTP security headers including{' '}
              <code className="text-zinc-300 font-mono">Strict-Transport-Security (max-age=63072000; includeSubDomains)</code>,{' '}
              <code className="text-zinc-300 font-mono">X-Frame-Options: DENY</code>,{' '}
              <code className="text-zinc-300 font-mono">X-Content-Type-Options: nosniff</code>,{' '}
              <code className="text-zinc-300 font-mono">Referrer-Policy</code>, and{' '}
              <code className="text-zinc-300 font-mono">Cache-Control: private, no-store</code> on authenticated API routes.
            </p>
          </div>

          <div className="rounded-xl border border-[#27272A] bg-[#111113] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <KeyRound className="w-4 h-4 text-amber-400" />
              Google Workspace OAuth Model
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Whitelisting the ScalePods GCP Client ID in Google Workspace Admin Console (
              <strong className="text-zinc-200">Manage App Access → Trusted</strong>) only lifts the unverified-app
              policy block. <strong className="text-zinc-200">Zero mailbox access</strong> is granted by admin
              whitelisting alone—access occurs only when an individual user explicitly completes OAuth consent,
              validated with HMAC-SHA256 signed <code className="text-zinc-300 font-mono">state</code> parameters.
            </p>
          </div>

          <div className="rounded-xl border border-[#27272A] bg-[#111113] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Database className="w-4 h-4 text-sky-400" />
              Tenant Isolation, 2FA & Audit Logs
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Workspace boundaries are enforced at the PostgreSQL layer via Row-Level Security (RLS) using{' '}
              <code className="text-zinc-300 font-mono">public.get_user_workspace_ids()</code>. Users can enroll
              TOTP Two-Factor Authentication (2FA), revoke all active sessions globally, export workspace data, or
              review immutable Security Audit Logs with CSV export.
            </p>
          </div>
        </section>

        {/* Application Defenses */}
        <section className="rounded-xl border border-[#27272A] bg-[#111113] p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldAlert className="w-4 h-4 text-rose-400" />
            Application-Layer Defenses
          </div>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-zinc-400">
            <li className="p-3 rounded-lg bg-[#18181B] border border-[#27272A]">
              <strong className="text-zinc-200 block mb-1">SSRF & Redirect Blocking</strong>
              Outbound webhooks resolve DNS before connecting, block loopback/RFC-1918/metadata IPs, enforce{' '}
              <code className="font-mono text-zinc-300">redirect: &apos;manual&apos;</code>, and sign payloads with HMAC-SHA256.
            </li>
            <li className="p-3 rounded-lg bg-[#18181B] border border-[#27272A]">
              <strong className="text-zinc-200 block mb-1">XSS & HTML Sanitization</strong>
              All inbound Unibox email bodies are sanitized via isomorphic DOMPurify before rendering in the browser.
            </li>
            <li className="p-3 rounded-lg bg-[#18181B] border border-[#27272A]">
              <strong className="text-zinc-200 block mb-1">Privacy-Preserving Tracking</strong>
              Open/click tracking events hash client IP addresses with SHA-256 instead of storing raw visitor IPs.
            </li>
            <li className="p-3 rounded-lg bg-[#18181B] border border-[#27272A]">
              <strong className="text-zinc-200 block mb-1">AI Prompt-Injection Isolation</strong>
              Inbound prospect messages are wrapped in strict XML delimiters (<code className="font-mono text-zinc-300">&lt;untrusted_prospect_email&gt;</code>) before AI classification.
            </li>
          </ul>
        </section>

        {/* Subprocessors Directory */}
        <section className="rounded-xl border border-[#27272A] bg-[#111113] p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Server className="w-4 h-4 text-blue-400" />
              Subprocessors Directory
            </div>
            <span className="text-[11px] text-zinc-500 font-mono">4 Core Infrastructure Providers</span>
          </div>
          <div className="overflow-x-auto rounded-lg border border-[#27272A]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#18181B] text-zinc-400 border-b border-[#27272A] text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Subprocessor</th>
                  <th className="px-4 py-2.5 font-medium">Purpose</th>
                  <th className="px-4 py-2.5 font-medium">Region</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272A]">
                {SUBPROCESSORS.map((sp) => (
                  <tr key={sp.name} className="hover:bg-[#18181B]/60">
                    <td className="px-4 py-3 font-medium text-zinc-200 whitespace-nowrap">{sp.name}</td>
                    <td className="px-4 py-3 text-zinc-400">{sp.purpose}</td>
                    <td className="px-4 py-3 text-zinc-400 font-mono text-[11px] whitespace-nowrap">{sp.region}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Footer */}
        <footer className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 text-xs text-zinc-500 border-t border-[#27272A]">
          <span>ScalePods Outreach — SOC 2-Aligned Security Architecture</span>
          <div className="flex items-center gap-4">
            <Link href="/privacy-center" className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1">
              GDPR / CCPA Privacy & Opt-Out Center
              <ExternalLink className="w-3 h-3" />
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}
