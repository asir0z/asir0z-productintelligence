# Lagrange Web v1 deployment and rollback

This runbook covers the dedicated `compose.web.production.yml` stack. It does
not alter the repository's existing `docker-compose.yml`, Cloudflare routing,
or the Product Intelligence Core stack.

## Preconditions

- Docker Engine with Compose v2 and enough space for a multi-stage Node image.
- A reachable, already-operated Core endpoint. The web stack never starts Core
  and never enables paid provider calls.
- TLS terminated by the existing reverse proxy. The app's host port binds only
  to `127.0.0.1`; do not expose it directly to the internet.
- A deployment env file copied from `apps/web/.env.production.example`, stored
  outside Git, with an immutable image tag and the correct `PI_CORE_API_URL`.

Run all commands from the repository root. In the examples, replace the env
file path once and keep using the same value:

```sh
export LAGRANGE_ENV=/etc/lagrange/web.env
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml config --quiet
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml build --pull web
```

Before promotion, require `npm audit --omit=dev`, unit/type/lint/build tests, and
the isolated Docker smoke test described below to pass. A full `npm audit` may
also report development-only lint parser/glob advisories; record them, but do
not force an incompatible framework downgrade into production.

## First owner bootstrap

Create the password file without a trailing command-line secret and restrict
it to the deploying operator. It must contain one line and meet the app's
password policy. Never place the password in the env file or shell history.

```sh
install -d -m 700 ./secrets
umask 077
read -r -s -p 'Initial OWNER password: ' OWNER_PASSWORD; printf '\n'
printf '%s\n' "$OWNER_PASSWORD" > ./secrets/owner-password.txt
unset OWNER_PASSWORD
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml --profile admin run --rm owner-bootstrap
rm ./secrets/owner-password.txt
```

The command is idempotent for the same normalized owner e-mail and refuses to
replace a different existing owner. Authentication state lives in the named
`lagrange_web_auth_data` volume (or `LAGRANGE_AUTH_VOLUME`) as `/data/auth.db`,
including SQLite WAL files. Back up all files through SQLite's backup command
or while the web service is stopped; do not copy only `auth.db` while running.

## Deploy and verify

```sh
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml up -d --no-deps web
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml ps
curl --fail --show-error http://127.0.0.1:3000/api/health
curl --head http://127.0.0.1:3000/login
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml logs --tail=100 web
```

Verify the public landing page and login manually through the existing TLS
endpoint, then verify an owner login, `/console`, logout, and a Core status
request. Do not change proxy/Cloudflare routing as part of this procedure.

For an isolated pre-deploy smoke test, use a disposable project and volume:

```sh
LAGRANGE_AUTH_VOLUME=lagrange_web_smoke_auth \
LAGRANGE_WEB_PORT=3100 \
docker compose -p lagrange-web-smoke --env-file "$LAGRANGE_ENV" -f compose.web.production.yml up -d --build web
curl --fail http://127.0.0.1:3100/api/health
docker compose -p lagrange-web-smoke --env-file "$LAGRANGE_ENV" -f compose.web.production.yml down --volumes
```

## Backup and rollback

Before each release, record the running immutable image tag and create a
consistent SQLite backup into an operator-controlled directory:

```sh
mkdir -p ./backups
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml exec -T web \
  node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/data/auth.db');d.exec(\"VACUUM INTO '/data/auth-backup.db'\");d.close()"
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml cp web:/data/auth-backup.db ./backups/auth-$(date +%Y%m%d-%H%M%S).db
```

To roll back application code, set `LAGRANGE_WEB_IMAGE_TAG` to the previously
recorded tag and recreate only `web`. Do not run the owner bootstrap again:

```sh
docker compose --env-file "$LAGRANGE_ENV" -f compose.web.production.yml up -d --no-deps --force-recreate web
```

This release adds no destructive schema migration, so the auth volume is
compatible with the prior code. If a future release changes that, stop `web`,
restore the matching backup into the named volume, preserve ownership
`1001:1001`, then start the prior image. Never use `down --volumes` on the real
stack; it deletes the persistent authentication database.
