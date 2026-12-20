#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "$SCRIPT_DIR/lib/common.sh"

ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

echo ""
echo "Exporting workflows with stable filenames..."
echo ""

if ! n8n_export_workflows_stable "$ROOT_DIR"; then
  exit 1
fi

echo ""
echo "Workflow export complete → $ROOT_DIR/workflows"
