#!/usr/bin/env bash
set -euo pipefail

# Safe repeatable sync helper for ScalePods Sales OS feature branches.
# Preserves all local uncommitted/committed progress via a backup branch + WIP commit,
# merges origin/main, and runs typegen + tsc verification.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

BRANCH="$(git branch --show-current)"
if [[ -z "$BRANCH" ]]; then
  echo "ERROR: Detached HEAD state. Checkout a feature branch before syncing."
  exit 1
fi

TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
SAFE_BRANCH="${BRANCH//\//-}"
BACKUP_BRANCH="backup/${SAFE_BRANCH}-${TIMESTAMP}"

echo "==> 1. Fetching latest origin/main..."
git fetch origin main

if [[ -n "$(git status --porcelain)" ]]; then
  echo "==> 2. Saving uncommitted changes into a safety WIP commit on ${BRANCH}..."
  git add -A
  git commit -m "chore(wip): auto-save before syncing origin/main (${TIMESTAMP})"
else
  echo "==> 2. Working tree is clean."
fi

echo "==> 3. Creating safety backup branch: ${BACKUP_BRANCH}"
git branch "${BACKUP_BRANCH}"

INCOMING="$(git log HEAD..origin/main --oneline)"
if [[ -z "$INCOMING" ]]; then
  echo "==> Already up to date with origin/main."
else
  echo "==> 4. Incoming commits from origin/main:"
  echo "$INCOMING"
  echo ""
  echo "==> 5. Merging origin/main into ${BRANCH}..."
  if ! git merge origin/main --no-edit; then
    echo ""
    echo "================================================================"
    echo "MERGE CONFLICTS DETECTED (your work is safe on ${BACKUP_BRANCH}):"
    git diff --name-only --diff-filter=U
    echo ""
    echo "Resolution guide:"
    echo "  - Voice / Admin / App Theme (app/globals.css, app/saas.css, layout.tsx): accept origin/main"
    echo "  - Email (components/email/*, lib/email/*): keep origin/main theme tokens (bg-canvas, bg-surface, text-fg, border-line) + your Email logic"
    echo "  - After resolving: git add -A && git commit --no-edit"
    echo "================================================================"
    exit 2
  fi
fi

echo "==> 6. Refreshing Next.js route types & running tsc --noEmit..."
rm -rf .next/types
npx next typegen
NODE_OPTIONS="--dns-result-order=ipv4first --max-old-space-size=4096" npx tsc --noEmit

echo ""
echo "SYNC_COMPLETE: ${BRANCH} is cleanly synced with origin/main (backup: ${BACKUP_BRANCH})."
