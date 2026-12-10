---
trigger: glob
globs: "**/*.tsx, **/*.css"
---

# ScalePods UI & React Rules (Applies to New & Modified `.tsx` / `.css` Files)

## Hard Bans
- Never introduce native `<select>`, `<input type="checkbox">`, `<input type="radio">`, `<dialog>`, `alert(`, `confirm(`, `prompt(`, `dangerouslySetInnerHTML`, or `target="_blank"` without `rel="noopener noreferrer"`. Compose primitives from `components/ui/` instead.
- Never rely on bare `bg-popover` or translucent backgrounds for floating menus/popovers/dropdowns (in `.dark`, `--popover` maps to translucent `--glass-fill`). Always set opaque `#141821` with `border-white/[0.08]`.

## React State & Performance
- For drawers/inspectors viewing a mutable list item, store `selectedId` and derive via `useMemo` instead of copying the object into `useState` (unless intentionally editing an isolated local form draft).
- Memoize heavy table rows (`React.memo`) and filter/sort derivations (`useMemo`).

## Required UX States & Accessibility
- Handle all 4 states on every data view: skeleton loading, empty state (icon + CTA), inline non-blocking error banner, and populated state.
- Slide-over drawers and dialogs must trap focus, close on `Escape`, use a sticky header + `flex-1 overflow-y-auto` scrollable body, and keep `pb-24` clearance above the bottom-right global Help pill (per `AGENTS.md`).
