# ScalePods Sales OS — Repo Guide

## Stack & Path Aliases
- **Framework:** Next.js App Router (16.x), React 19, TypeScript, Tailwind CSS v3.4 (`^3.4.19`), Supabase Postgres + RLS.
- **Root Layout:** `app/`, `components/`, `lib/` at repo root (`@/*` -> `./*`; there is no `src/` directory).

## Verified Repo Map
- **Email Channel:** `app/api/email/**`, `components/email/**`, `lib/email/**`
- **AI Copilot (Unified Core + Plugins):** `lib/ai/core/`, `lib/ai/plugins/`, `lib/ai/kb/`, `lib/ai/ui/`
- **Lead Discovery Waterfall (Feature-Flagged):** `lib/lead-gen/`, `components/lead-gen/`
- **Shared UI Primitives:** `components/ui/` (reusable Radix + shadcn controls)
- **Database Migrations:** `supabase/migrations/email/` (alongside `shared/`, `voice/`, `whatsapp/`)

## Token & Boundary Rules
- **Do NOT scan, grep, or read** inside `.next/`, `node_modules/`, `package-lock.json`, `tsconfig.tsbuildinfo`, `app/dashboard/voice/`, `lib/voice/`, `app/api/voice/`, `app/dashboard/admin/`, `lib/admin/`, or `app/api/admin/` unless explicitly tasked there.
- **Read directly:** Start from `@`-mentioned files and direct imports rather than broad repo searches.
- **Stop & ask:** If `git status --short` is unexpectedly dirty or a task requires touching a forbidden boundary file, stop and confirm before editing.

## ScalePods Dark Design & Layout Anchor (`.dark` in `app/globals.css`)
- **Surfaces:** Canvas `#06070B` (`--bg-app`), card/layer1 `#0E1117` (`--bg-layer1`), elevated/floating `#141821` (`--bg-layer2`), interactive `#1C212C` (`--bg-layer3`).
- **Borders & Glass:** Subtle hairline `border-white/[0.08]` (`--hairline`), glass fill `rgba(255,255,255,0.045)` (`--glass-fill`) for cards only.
- **Popover Trap Guard:** NEVER use bare `bg-popover` on floating menus, selects, or dialogs (in `.dark`, `--popover` aliases translucent `--glass-fill`); always apply opaque `bg-[#141821] text-slate-100 border border-white/[0.08] shadow-2xl`.
- **Shared Shell & Z-Index:** `app/dashboard/layout.tsx` owns the sticky breadcrumb header and bottom-right global `Help` pill (`z-[250]`). Drawers/modals must use `z-[60]` with `pb-24` bottom clearance; dashboard views need clean top spacing.
- **Primitives:** Always compose from `components/ui/` (`select`, `checkbox`, `switch`, `dialog`, `sheet`, `dropdown-menu`, `popover`, `tooltip`, `tabs`, `badge`, `table`, `skeleton`, `sonner`) instead of raw HTML form/modal elements.

## Commands
- **Typecheck:** `NODE_OPTIONS="--dns-result-order=ipv4first --max-old-space-size=4096" npx tsc --noEmit`
- **Build:** `NODE_OPTIONS="--dns-result-order=ipv4first --max-old-space-size=4096" npm run build`
