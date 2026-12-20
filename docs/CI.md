# CI

`.github/workflows/ci.yml` runs on pull requests targeting `main`, on pushes
to `main`, and on manual dispatch. Independent jobs on `ubuntu-24.04`;
`core` and `web` run Node 24, `core-node22` runs Node 22 (the pi-core
production image, `core/Dockerfile`):

| Job | Directory | Steps |
| --- | --- | --- |
| `core` | `core/` | `node --test` (no dependencies, no install) |
| `core-node22` | `core/` | `node --test` on Node 22 — compatibility only, not a required check |
| `web` | `apps/web/` | `npm ci` → `node --test "test/**/*.test.mjs"` (only if `apps/web/test/` exists) → `npm run typecheck` → `next build --webpack` |

## Offline guarantees

- No secrets are referenced; `APIFY_TOKEN` / `OPENAI_API_KEY` are never set.
- `PI_CORE_ALLOW_NEW_APIFY_RUN=false` and `PI_INTELLIGENCE_PROVIDER=null`
  are set workflow-wide, so nothing can start a billable acquisition run or
  call an LLM provider.
- `permissions: contents: read`; checkout does not persist credentials;
  actions are pinned to commit SHAs. No `pull_request_target`.

## Reproduce locally

```sh
export CI=true NEXT_TELEMETRY_DISABLED=1 PI_CORE_ALLOW_NEW_APIFY_RUN=false PI_INTELLIGENCE_PROVIDER=null
(cd core && node --test)
cd apps/web && npm ci && { [ ! -d test ] || node --test "test/**/*.test.mjs"; } \
  && npm run typecheck && npx --no-install next build --webpack
```
