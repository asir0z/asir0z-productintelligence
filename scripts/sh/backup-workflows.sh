#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="$ROOT_DIR/backup/workflows"
STAMP="$(date +%Y-%m-%d_%H-%M)"
OUT_FILE="workflow_${STAMP}.json"

mkdir -p "$BACKUP_DIR"

if ! docker ps --filter "name=^n8n$" --format '{{.Names}}' | grep -qx "n8n"; then
  echo "n8n container is not running. Start the stack first."
  exit 1
fi

docker exec n8n n8n export:workflow --all --output="/tmp/${OUT_FILE}"
docker cp "n8n:/tmp/${OUT_FILE}" "$BACKUP_DIR/$OUT_FILE"

echo ""
echo "Workflow backup complete: $BACKUP_DIR/$OUT_FILE"
