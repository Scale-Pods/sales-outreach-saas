---
name: scalepods-ui-craft
description: Visual design system, layout containment, progressive disclosure, and CRM UX craft standards for ScalePods Sales SaaS. Apply whenever editing or creating any UI component under src/.
---

# ScalePods UI Craft & Layout Standards

## 1. Visual Reference Benchmarks
- **Linear & Raycast (Surface & Typography):**
  - Canvas: `#09090B`
  - Card surfaces: `#101013`
  - Elevated controls / inputs / hover popovers: `#16161A`
  - Hairline borders: `1px solid border-white/[0.08]` (hover/active overlays `border-white/[0.12]` to `border-white/[0.16]`)
  - Single primary brand accent: `#2563EB` (`blue-600`)
  - Zero decorative emojis or sparkle icons (`✨` / `<Sparkles />`) in headings, buttons, or modals.
  - Enforce `tabular-nums` on every counter, price, KPI, percentage, and date/time column.
- **Attio, HubSpot & GoHighLevel (CRM & Tables):**
  - Contained spreadsheet-fast tables (`w-full max-w-full overflow-x-auto` inside `min-w-0`) with sticky primary entity column on wide datasets.
  - Zero full-page reloads: clicking any lead/deal row opens a right-hand **360° Slide-Over Drawer** with inline-editable properties, quick actions, and a unified omnichannel timeline structured cleanly for Email now and WhatsApp / Voice AI later.
  - Smart Views + multi-select checkboxes + floating bottom Bulk Action Bar.
- **Stripe Billing & Vercel Dashboard (Billing & Settings):**
  - Scannable pricing cards, crisp usage meters (`tabular-nums`), visual status indicators/timelines, and uncluttered GST invoice tables.

## 2. Progressive Disclosure Rule (No Walls of Text)
- Never place 2–3 line static prose paragraphs explaining standard concepts inside cards, tables, modals, or settings panels.
- Keep visible subtitles and helper lines to **1 concise line max**.
- Move setup instructions, tax breakdowns, autopay retry mechanics, and feature explanations into **`<InfoHoverCard />`** (`src/components/ui/InfoHoverCard.tsx`) with smooth `150ms ease-out` opacity + `translateY(2px)` popover transition (`max-w-xs`, `#16161A`, `border-white/[0.12]`).

## 3. Strict Text & Container Containment Rule
- Every flex child containing text, `<Select />`, or native `<select>` **must** include `min-w-0` so text truncates cleanly instead of pushing containers off-screen.
- Every `<table />` wrapper **must** use `w-full max-w-full overflow-x-auto` nested inside a `min-w-0` parent container so tables never clip off left/right viewport edges.
- Every `<select>` / dropdown trigger **must** include `min-w-0 truncate pr-8` (for native selects) or `min-w-0 truncate` inner span (for `<Select />`) with concise option labels so text never collides with borders or chevrons.

## 4. Email Content Contrast Isolation (Unibox & Campaign Previews)
- Never render raw external HTML emails directly onto dark `#09090B` / `#101013` backgrounds where dark inline styles or blue-on-dark links lose readability. Render external HTML inside an isolated light-surface reading frame (`bg-white text-zinc-900 rounded-lg p-5 shadow-sm overflow-x-auto`) with scoped link/image resets.
- Render Campaign Spintax & signature previews as realistic email cards (From / To / Subject / proportional typography body), never raw monospace `<pre>` dumps.
