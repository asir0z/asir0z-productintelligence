#!/usr/bin/env bash
# Export n8n workflows with stable names, then optionally commit and push.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "$SCRIPT_DIR/lib/common.sh"

ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT_DIR"

step() { echo ""; echo "==> $*"; }

step "Checking Docker and n8n"

if ! docker info >/dev/null 2>&1; then
  echo "ERROR: Docker is not running."
  echo "Start Docker Desktop / the Docker daemon, then retry."
  exit 1
fi

if ! docker ps --filter "name=^n8n$" --format '{{.Names}}' | grep -qx "n8n"; then
  echo "ERROR: n8n container is not running."
  echo "Start the stack first: ./scripts/sh/start.sh"
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "ERROR: git is not available on PATH."
  exit 1
fi

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "ERROR: $ROOT_DIR is not a git repository."
  exit 1
fi

step "Exporting workflows from n8n (stable filenames)"

if ! n8n_export_workflows_stable "$ROOT_DIR"; then
  exit 1
fi

step "Checking for workflow changes"

if [[ -z "$(git status --porcelain -- workflows/)" ]]; then
  echo "No workflow file changes detected under workflows/."
  echo "Nothing to commit. (n8n UI save is already in the Docker volume.)"
  exit 0
fi

echo ""
echo "git status (workflows/):"
git status -- workflows/
echo ""
echo "git diff --stat (workflows/):"
git diff --stat -- workflows/ || true
git diff --cached --stat -- workflows/ || true

step "Commit"
read -r -p "Commit message: " commit_message
if [[ -z "${commit_message// }" ]]; then
  echo "ERROR: Commit message cannot be empty. Aborting without staging."
  exit 1
fi

step "Staging workflow files"
git add -- workflows/

# Guard: only workflows/ and never blocked paths
while IFS= read -r path; do
  [[ -z "$path" ]] && continue
  if n8n_is_blocked_path "$path"; then
    echo "ERROR: Blocked/secret path was staged: $path"
    git restore --staged -- "$path" 2>/dev/null || git reset HEAD -- "$path" >/dev/null 2>&1 || true
    exit 1
  fi
  case "$path" in
    workflows/*) ;;
    *)
      echo "ERROR: Unexpected non-workflow path staged: $path"
      git restore --staged -- "$path" 2>/dev/null || git reset HEAD -- "$path" >/dev/null 2>&1 || true
      exit 1
      ;;
  esac
done < <(git diff --cached --name-only)

mapfile -t other_dirty < <(
  git status --porcelain | sed -E 's/^.. //; s/^"//; s/"$//' | while read -r p; do
    [[ -z "$p" ]] && continue
    case "$p" in
      workflows/*) continue ;;
    esac
    if n8n_is_blocked_path "$p"; then
      continue
    fi
    printf '%s\n' "$p"
  done | sort -u
)

if ((${#other_dirty[@]} > 0)); then
  echo ""
  echo "Other modified files (not staged):"
  for p in "${other_dirty[@]}"; do
    echo "  $p"
  done
  read -r -p "Stage these additional files too? (y/N): " include_other
  if [[ "$include_other" =~ ^[Yy]([Ee][Ss])?$ ]]; then
    for p in "${other_dirty[@]}"; do
      if n8n_is_blocked_path "$p"; then
        echo "Skipping blocked path: $p"
        continue
      fi
      git add -- "$p" || echo "WARNING: Could not stage $p"
    done
  fi
fi

mapfile -t staged_after < <(git diff --cached --name-only)
if ((${#staged_after[@]} == 0)); then
  echo "Nothing staged. Aborting."
  exit 0
fi

echo ""
echo "Staged files:"
for p in "${staged_after[@]}"; do
  echo "  $p"
done

read -r -p "Create commit now? (Y/n): " confirm_commit
if [[ "$confirm_commit" =~ ^[Nn][Oo]?$ ]]; then
  echo "Unstaging and aborting."
  git restore --staged -- "${staged_after[@]}" 2>/dev/null || git reset HEAD -- "${staged_after[@]}" >/dev/null 2>&1 || true
  exit 1
fi

git commit -m "$commit_message"
echo "Commit created."

step "Push"
branch="$(git rev-parse --abbrev-ref HEAD)"
read -r -p "Push to origin/$branch now? (y/N): " push_confirm
if [[ "$push_confirm" =~ ^[Yy]([Ee][Ss])?$ ]]; then
  if ! git push -u origin HEAD; then
    echo "ERROR: git push failed. Commit exists locally; push manually when ready."
    exit 1
  fi
  echo "Pushed to origin/$branch."
else
  echo "Skipped push. Commit is local only."
fi

echo ""
echo "Done."
exit 0
