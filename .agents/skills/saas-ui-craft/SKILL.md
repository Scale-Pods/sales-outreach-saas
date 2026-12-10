---
name: saas-ui-craft
description: ScalePods-native B2B SaaS UI craft guide locked to verified Midnight Glass dark tokens, compact table density, semantic badges, and micro-interaction states. Use when designing or polishing any ScalePods dashboard page, table, toolbar, or drawer.
---

# ScalePods SaaS UI Craft

Always anchor UI work strictly to ScalePods' verified tokens in `app/globals.css` and `tailwind.config.ts`. Never invent experimental color schemes or custom Google font imports.

## Verified Surface & Token Stack
- **Canvas & Surfaces (`.dark`):** App canvas `#06070B` (`--bg-app`), primary card/panel `#0E1117` (`--bg-layer1`), floating/elevated popover/dialog `#141821` (`--bg-layer2`), interactive hover/active surface `#1C212C` (`--bg-layer3`).
- **Borders & Typography:** `border-white/[0.08]` (`--hairline`), existing `Plus Jakarta Sans` UI stack + system monospace (`font-mono`), and CSS `--radius-*` tokens.
- **Opaque Floating Rule:** Never rely on bare `bg-popover` for menus, selects, or dropdowns; explicitly pair `bg-[#141821] text-slate-100 border border-white/[0.08] shadow-2xl`.

## Hierarchy & Density
- Use a strict **4px / 8px** spacing rhythm (`gap-2`, `gap-3`, `p-4`, `p-6`).
- Allow **one primary CTA** per toolbar or modal footer (`bg-[#0A84FF]` / primary button); keep secondary actions ghost or hairline-bordered.
- Keep toolbar inputs, selects, and buttons compact (**36px–40px** height, `h-9` or `h-10`) with `truncate` and `min-w-0` on flex children.
- Apply `tabular-nums` to all counts, credit balances, latency timings, and rates.
- Align text columns left and numeric/metric columns right in data tables.

## Tables & Filter Bars
- Wrap tables in `w-full max-w-full overflow-x-auto` containers with sticky headers (`sticky top-0 bg-[#0E1117] border-b border-white/[0.08]`) and crisp `hover:bg-white/[0.03]` row hover states.
- Use Lucide icon strips with accessible tooltips (`components/ui/tooltip.tsx`) instead of noisy inline text clutter.
- Semantic status badge palette:
  - **Verified / Healthy / Active:** Emerald (`bg-emerald-500/15 text-emerald-300 border-emerald-500/30`)
  - **Warning / Pending / Masked:** Amber (`bg-amber-500/15 text-amber-300 border-amber-500/30`)
  - **Error / Bounced / Blocked:** Rose (`bg-rose-500/15 text-rose-300 border-rose-500/30`)
  - **Muted / Neutral / Draft:** Zinc/Slate (`bg-white/[0.05] text-zinc-400 border-white/[0.08]`)

## Micro-States & Copy
- Use concise, active-voice labels ("Save Changes", "Run Live Check") rather than passive filler.
- Provide immediate 1-click copy feedback (`Check` icon swap for ~1.5s) on copyable tokens, emails, and snippets.
- Show `Loader2` (`animate-spin`) inside disabled async submit buttons to prevent duplicate submissions.
- Avoid walls of bare `—` dashes in preview tables; show compact readiness indicators (`Email Ready`, `Phone Ready`, `Company Profile`) or clear helper tooltips when fields are masked pre-enrichment.
- Keep state transitions subtle and responsive (`transition-colors duration-150`).
