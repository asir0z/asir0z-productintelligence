#!/usr/bin/env bash
# Shared helpers for stable workflow export (sourced by export / save scripts).
# shellcheck shell=bash

n8n_project_root() {
  cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd
}

n8n_safe_filename() {
  local name="$1"
  python3 - "$name" <<'PY'
import re, sys
raw = sys.argv[1]
safe = re.sub(r"[^\w\-.]+", "_", raw).strip("._") or "workflow"
print(safe)
PY
}

n8n_workflow_meta() {
  # prints: id<TAB>safe_name
  local file="$1"
  python3 - "$file" <<'PY'
import json, re, sys
from pathlib import Path
p = Path(sys.argv[1])
data = json.loads(p.read_text(encoding="utf-8"))
wf = data[0] if isinstance(data, list) else data
wid = str(wf.get("id") or "")
raw = (wf.get("name") or p.stem)
safe = re.sub(r"[^\w\-.]+", "_", raw).strip("._") or "workflow"
print(f"{wid}\t{safe}")
PY
}

n8n_find_file_by_id() {
  local export_dir="$1"
  local workflow_id="$2"
  local f meta id
  shopt -s nullglob
  for f in "$export_dir"/*.json; do
    meta="$(n8n_workflow_meta "$f" 2>/dev/null || true)"
    id="${meta%%$'\t'*}"
    if [[ -n "$id" && "$id" == "$workflow_id" ]]; then
      printf '%s\n' "$f"
      return 0
    fi
  done
  return 1
}

n8n_export_workflows_stable() {
  local root_dir="$1"
  local export_dir="$root_dir/workflows"
  local tmp_dir="/tmp/n8n_workflows_export"
  local local_tmp src file meta wid safe preferred existing dest

  mkdir -p "$export_dir"

  if ! docker info >/dev/null 2>&1; then
    echo "ERROR: Docker is not running." >&2
    return 1
  fi

  if ! docker ps --filter "name=^n8n$" --format '{{.Names}}' | grep -qx "n8n"; then
    echo "ERROR: n8n container is not running. Start the stack first." >&2
    return 1
  fi

  docker exec n8n sh -c "rm -rf '$tmp_dir' && mkdir -p '$tmp_dir'"
  docker exec n8n n8n export:workflow --all --separate --pretty --output="$tmp_dir/"

  local_tmp="$(mktemp -d)"
  docker cp "n8n:${tmp_dir}" "$local_tmp"
  src="$local_tmp/$(basename "$tmp_dir")"

  shopt -s nullglob
  for file in "$src"/*.json; do
    meta="$(n8n_workflow_meta "$file")"
    wid="${meta%%$'\t'*}"
    safe="${meta#*$'\t'}"

    if [[ -z "$wid" ]]; then
      echo "WARNING: Skipping invalid export: $file" >&2
      continue
    fi

    preferred="$export_dir/${safe}.json"
    collision="$export_dir/${safe}_${wid}.json"
    existing="$(n8n_find_file_by_id "$export_dir" "$wid" || true)"

    preferred_available=1
    if [[ -f "$preferred" ]]; then
      existing_id="$(n8n_workflow_meta "$preferred" | cut -f1 || true)"
      if [[ -n "$existing_id" && "$existing_id" != "$wid" ]]; then
        preferred_available=0
      fi
    fi

    if [[ "$preferred_available" -eq 1 ]]; then
      dest="$preferred"
    else
      dest="$collision"
      if [[ -z "$existing" && -f "$collision" ]]; then
        existing="$collision"
      fi
    fi

    cp "$file" "$dest"
    echo "  $dest"

    if [[ -n "${existing:-}" && "$existing" != "$dest" && -f "$existing" ]]; then
      rm -f "$existing"
    fi
  done

  rm -rf "$local_tmp"
  docker exec n8n sh -c "rm -rf '$tmp_dir'" >/dev/null 2>&1 || true
}

n8n_is_blocked_path() {
  local path="$1"
  case "$path" in
    .env|.env.*|n8n_data|n8n_data/*|backup|backup/*|*.sqlite|*.sqlite-shm|*.sqlite-wal|*.db)
      return 0
      ;;
  esac
  case "$path" in
    */credentials|*/credentials/*|credentials|credentials/*)
      return 0
      ;;
  esac
  return 1
}
