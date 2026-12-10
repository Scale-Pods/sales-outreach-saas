---
name: ui-qa-audit
description: Run before committing any UI or dashboard change to audit new/modified .tsx files for raw HTML controls, XSS/link hazards, stale state, translucent popover regressions, layout clipping, and overlap.
---

# ScalePods Pre-Commit UI QA Audit

Run these 4 verification steps before committing any dashboard or UI change.

## Step 1 — Automated Diff Hygiene & Security Scan
Inspect **only** added or modified `.tsx` files (`git diff --name-only` / untracked `.tsx` files in the workspace) and flag any match for:
- Raw form/modal HTML elements: `<select`, `type="checkbox"`, `type="radio"`, `<dialog`
- Browser blocking dialogs: `alert(`, `confirm(`, `prompt(`
- XSS / unsafe link hazards: `dangerouslySetInnerHTML`, `target="_blank"` missing `rel="noopener noreferrer"`
- Translucent popover trap: bare `bg-popover` without an opaque `#141821` (or explicit dark hex) background override

```bash
git status --porcelain | awk '{print $NF}' | grep '\.tsx$' | xargs -r rg -n '<select|type="checkbox"|type="radio"|<dialog|\b(alert|confirm|prompt)\(|dangerouslySetInnerHTML|bg-popover'
```

Also inspect every `target="_blank"` occurrence in modified `.tsx` files to confirm `rel="noopener noreferrer"` is present on the same tag.

## Step 2 — React State, UX States & Accessibility Audit
Review every modified/added `.tsx` file manually to confirm:
- No stale object-snapshot `useState` when inspecting a mutable list item (use `selectedId` + `useMemo`, except intentional isolated form drafts).
- Data-fetching views render all 4 states cleanly: skeleton loading, empty state (icon + CTA), inline non-blocking error banner, and populated state.
- Any new dialog or slide-over drawer implements `Escape` closing, focus trapping, sticky header + `flex-1 overflow-y-auto` scrollable body, and `pb-24` clearance above the bottom-right global Help pill.

## Step 3 — Typecheck & Production Build Gate
Run both commands and require exit status `0`:

```bash
NODE_OPTIONS="--dns-result-order=ipv4first --max-old-space-size=4096" npx tsc --noEmit
NODE_OPTIONS="--dns-result-order=ipv4first --max-old-space-size=4096" npm run build
```

## Step 4 — Visual Browser Check (Honest Reporting)
1. Check whether Playwright AND a live server on `http://127.0.0.1:3000` are available.
2. **If available:** Render modified routes at `1440x900`, `1280x720`, and `390x844` and verify:
   - Zero `console.error` or uncaught `pageerror` events
   - Zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`)
   - Zero overlap with the global bottom-right Help pill (`z-[250]`)
   - Unclipped top headers and sticky toolbars
3. **If Playwright or `http://127.0.0.1:3000` is unavailable:** Explicitly report `VISUAL_CHECK_SKIPPED` with the reason — **never** report visual verification as passed when skipped.
