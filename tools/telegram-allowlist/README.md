# Telegram owner-only allowlist (PI-ALLOW-01)

`workflows/Telegram_Product_Report.json` runs every incoming message through
**Check Chat Allowlist** right after `Extract Request`, before any reply node,
the Product Intelligence sub-workflow, Core or Apify. It is an n8n Data Table
`rowExists` lookup:

- Data Table **`pi_telegram_allowlist`**, one **string** column **`chat_id`**,
  referenced by name. Chat IDs live only in that table, never in a workflow,
  the repo or a log.
- Listed chat: the request continues unchanged.
- Any other chat: no item comes out of the gate and the execution ends
  silently. No Telegram reply is sent and nothing else is called.
- No table, or a lookup error: the gate node errors and the execution stops.
  This is fail-closed, so nobody gets through and nothing is sent.

## Adding a chat

Data Table rows are only usable from the n8n **server** process.
`n8n execute` does not load the data-table module ("module is disabled"), and
Code nodes and expressions cannot read `$env` by default. A row must therefore
be added through n8n itself: the Data Tables UI, or the public API
(`/api/v1/data-tables`) with an owner-created API key.

## Tools (run inside the n8n container)

- `extract-chat-id.cjs`: `node - <executionId>... < extract-chat-id.cjs`.
  Reads the Telegram Trigger chat of the given executions of the Telegram
  workflow from n8n's database (read-only) and writes the ID to stdout only,
  for capture into a shell variable that is never echoed. It refuses, with
  nothing on stdout, unless every execution is the same private chat.
- `verify-allowlist.cjs`: `node - [expectedFingerprint] < verify-allowlist.cjs`.
  Prints the table's rows as `sha256:` fingerprints only. With a fingerprint,
  it exits 1 unless exactly that one row exists.

`PI_N8N_DB` / `PI_TG_WORKFLOW_ID` override the database path and workflow ID,
for isolated acceptance only.
