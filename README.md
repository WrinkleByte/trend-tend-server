# Trend & Tend Server

Track maintenance for your home, vehicles, and equipment (lawn mowers, snow blowers, HVAC systems, and more) — service history, recurring reminders, and costs, all in one place.

This repository contains the **open-source backend and web app**, licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). Anyone can run it, study it, change it, and share it — including businesses.

The native iOS and Android apps (sold separately through the App Store and Google Play, and fully usable without a server) are proprietary and not part of this repository. They sync with this server over the protocol described in [`docs/architecture.md`](docs/architecture.md). Developer notes and architectural invariants: [`docs/development.md`](docs/development.md).

## Help and more

- **Product overview and the mobile apps:** [wrinklebyte.com/products](https://wrinklebyte.com/products.html)
- **Common questions:** [Trend & Tend FAQ](https://wrinklebyte.com/trend-tend-faq.html)
- **Get help:** [wrinklebyte.com/help](https://wrinklebyte.com/help.html)
- **Bug reports and feature requests for the server or web app:** [GitHub issues](https://github.com/wrinklebyte/trend-tend-server/issues)
- **How your data is handled:** [Trend & Tend privacy model](https://wrinklebyte.com/trend-tend-privacy.html)
- **Ready-to-run image:** [Docker Hub](https://hub.docker.com/r/wrinklebyte/trend-tend-server) and [GHCR](https://github.com/orgs/wrinklebyte/packages?repo_name=trend-tend-server); see [Self-hosting](#self-hosting-production) below

## Repository layout

- `backend/` — FastAPI + PostgreSQL API server
- `web/` — React + Vite web app (also an installable offline-capable PWA)
- `docs/` — architecture and design documentation
  - [`docs/architecture.md`](docs/architecture.md) — full system architecture
  - [`docs/pwa-offline.md`](docs/pwa-offline.md) — offline/PWA design for the mobile web experience

## Prerequisites

- **Docker** and **Docker Compose** (recommended path — see Quickstart below), **or**
- **Python 3.11+** and a local **PostgreSQL 16** for running the backend outside Docker
- **Node.js 20+** for the web app

## Self-hosting (production)

To actually run an instance, for yourself, your household, or the mobile
apps to sync with, use one of the two options below, not the development
stack further down. Both run the same image, `wrinklebyte/trend-tend-server`,
on amd64 and arm64 (Raspberry Pi, Apple silicon, most NAS boxes).

### Option 1: one container (quickest)

`wrinklebyte/trend-tend-server` runs the API and the web app, with a
built-in PostgreSQL:

```bash
docker run -d --name trend-tend --restart unless-stopped \
  -p 8080:8080 \
  -e FRONTEND_URL=http://<your-host>:8080 \
  -v trend-tend:/data \
  wrinklebyte/trend-tend-server
```

Open `FRONTEND_URL` in a browser and create the first account; it becomes
the instance admin. Point the mobile apps at the same address.

- **`FRONTEND_URL`** is the address people use to reach the server. It goes
  into password-reset and invite emails and the mobile pairing code. Use your
  HTTPS address if you put a reverse proxy in front.
- **Everything lives in `/data`**: the database, attachments, and
  `secrets.env`, which holds the database passwords, the login-signing key
  and the key that encrypts the secrets kept in the database, generated on
  first start. Nothing listens except port 8080.
- **Back up** by stopping the container and archiving the volume, which
  captures all three together:
  ```bash
  docker stop trend-tend
  docker run --rm -v trend-tend:/data -v "$PWD":/backup alpine \
    tar czf /backup/trend-tend-$(date +%F).tgz -C /data .
  docker start trend-tend
  ```
- **Update**: back up, then `docker pull wrinklebyte/trend-tend-server`,
  remove the container and run the same `docker run` again. Migrations run
  automatically. Pin a version tag (for example `:1.15.0`) instead of the
  default `latest` if you'd rather choose when to update.
- **Settings** such as SMTP are environment variables (the `SMTP_*` names in
  [`.env.prod.example`](.env.prod.example)) or the admin settings page.
- The image runs PostgreSQL 16. If a future release changes that, it will
  say so in its release notes, and the container refuses to start on a
  mismatched database rather than touch it.

### Option 2: PostgreSQL in its own container (Docker Compose)

The same server image can use a separate PostgreSQL instead of its built-in
one: set `DATABASE_URL` and it starts no database of its own.
`docker-compose.prod.yml` runs it that way next to the official `postgres`
image, which keeps PostgreSQL upgrades and database backups on their usual
path:

```bash
cp .env.prod.example .env    # set POSTGRES_PASSWORD and FRONTEND_URL
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

That pulls `wrinklebyte/trend-tend-server` at the version pinned by
`WRINKLEBYTE_VERSION` (the identical image is on GHCR; set
`WRINKLEBYTE_IMAGE_PREFIX=ghcr.io/wrinklebyte` to use it). To build from this
source tree instead, use `up -d --build`.

- **One port** (`WEB_HOST_PORT`, default 8080) serves the app and the API on
  the same origin; PostgreSQL isn't published at all. Point the mobile apps
  at the same URL as the web app.
- **Secrets:** Compose refuses to start until `POSTGRES_PASSWORD` and
  `FRONTEND_URL` are set. `APP_DB_PASSWORD` and `JWT_SECRET` are optional:
  left unset, the server generates them once and keeps them in its
  `server_data` volume.
- **Hardened:** non-root, read-only root filesystem, no new privileges.
  Migrations run automatically on each start.
- **Data** lives in three named volumes: `postgres_data`, `attachments_data`
  and `server_data`. Back up all three.
- **Your own PostgreSQL** works the same way: point `DATABASE_URL`
  (`postgresql+asyncpg://...`) at a database named `wrinklebyte`, owned by a
  role named `wrinklebyte` that may create roles. The server adds a
  `wrinklebyte_app` role for its own queries, so row-level security applies.

Updating: back up the volumes, set `WRINKLEBYTE_VERSION` in `.env` to the
new release (or remove it to use this file's default), then `pull` and
`up -d --remove-orphans`.

**Coming from 1.0.x**, which ran separate `trend-tend-api` and
`trend-tend-web` containers: replace `docker-compose.prod.yml` with the new
one, keep your `.env` and volumes as they are, then `pull` and
`up -d --remove-orphans`. The old containers are removed and the server
takes over the same database and attachments. The `trend-tend-api` and
`trend-tend-web` images are no longer published after 1.0.1.

### Optional: sync away from home (Tailscale)

By default the phones sync only where they can reach your server, usually at
home. Away-from-home access lets them sync from anywhere, without opening a
port on your router or putting the server on the internet. It uses your
household's own free [Tailscale](https://tailscale.com) account. Tailscale is
built into the server image and into the mobile apps (1.10 and later), so
nothing is installed on the server or the phones, and nobody signs in to
anything on the phones.

It's off until you turn it on, and until then the server never contacts
Tailscale. To turn it on, as the instance admin open **Settings →
Away-from-home access** in the web app, choose **Automatic** or **Manual**,
and follow the steps, with links straight to the right pages:

1. **Create a free Tailscale account** (Google, Apple, Microsoft or GitHub
   sign-in). One just for Trend & Tend is simplest and safest; one you already
   use works too.
2. **Automatic:** create an API access token in Tailscale's admin page
   (Settings → Keys → Generate access token, 1 day is enough) and paste it
   into the page. The server uses it once to add the `tag:trend-tend` tag to
   your access policy (only that entry; your comments and other rules stay),
   or, if you say the account is just for Trend & Tend, to replace the policy
   with one that lets phones reach the sync port and nothing else. Then it
   creates its credential. The token is never stored; revoke it afterwards if
   you like.
3. **Manual**, if you'd rather not hand over an access token: paste the access
   policy the page shows into Tailscale's Access controls, then create a
   credential (Trust credentials → OAuth, scope Auth Keys write, tag
   `tag:trend-tend`) and paste its two values into the page.

The server then joins your tailnet by itself, as `trend-tend`, and the page
says Ready. On each phone: **Settings → Sync & Household → Sync away from
home**.

How it works and what it shares:

- **Traffic:** port 80 on your tailnet is forwarded to the server, plain TCP.
  Phone traffic is encrypted end to end by WireGuard, and the server's API
  keys still guard every request. It is never published to the internet (no
  Funnel). Tailscale runs unprivileged in userspace, with no VPN device and
  no change to the host.
- **Tailscale sees** device names, addresses and connection times, under its
  own privacy policy. Diagnostic log upload to Tailscale is off, on the server
  (`--no-logs-no-support`) and in the apps.
- **Keys:** the server and each phone join with a single-use key, tagged
  `tag:trend-tend`, that expires after an hour. Tagged devices don't expire,
  so nothing needs renewing. Any paired device on this server can ask for a
  phone key.
- **The credential** is stored encrypted (see Backups) and can only make
  keys; it can't read or change anything else in your Tailscale account.
- **Turning it off:** **Turn off** on the same page disconnects the server
  from Tailscale, stops it contacting Tailscale, and forgets the credential.
  Turning it back on brings the server back under the same name, so phones
  already set up keep working. Devices stay listed, offline, in Tailscale's
  admin page (Machines) until you remove them there, including phones that
  turned the switch off or uninstalled the app.
- **Options** (`.env`): `TAILSCALE_HOSTNAME` (default `trend-tend`), and
  `TAILSCALE_TAGS` if your credential has other tags than `tag:trend-tend`
  (list all of them). `TAILSCALE_DEBUG=1` shows Tailscale's own log.

Tailscale is a trademark of Tailscale Inc., which isn't affiliated with this
project.

### Either option

- **TLS:** put a reverse proxy (Caddy, Traefik, a Cloudflare tunnel, ...) in
  front for anything reachable beyond your LAN. The server itself speaks
  plain HTTP.
- The first account registered becomes the instance admin (see
  [Administering a self-hosted instance](#administering-a-self-hosted-instance)).
  Set up that account straight after first start, or turn off
  self-registration afterwards.
- **Locked out** before email is set up? Reset a password from inside the
  container: `docker exec -it trend-tend trend-tend-reset-password --list`,
  then `... trend-tend-reset-password user@example.com` (with Compose:
  `docker compose -f docker-compose.prod.yml exec server trend-tend-reset-password ...`).
- **Backups (Docker Compose):** your data is the database **and** the
  attachment files (photos, receipts, Library documents), which live in their
  own volume. `scripts/backup.sh /path/to/backups` (run from the folder with
  your compose file) writes both, plus the server's generated keys
  (`secrets.env`: the email password and Tailscale credential are stored
  encrypted, and this key decrypts them), checks the dump, and keeps the newest 14; it
  suits a nightly cron job, and its header has an example. Keep the
  destination on a different disk or machine. To restore, stop the server,
  then load the database and the files:
  ```sh
  docker compose -f docker-compose.prod.yml stop server
  docker compose -f docker-compose.prod.yml exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < BACKUP/database.dump
  docker compose -f docker-compose.prod.yml run --rm -T --no-deps --entrypoint tar server -C /data -xf - < BACKUP/attachments.tar
  docker compose -f docker-compose.prod.yml run --rm -T --no-deps --entrypoint sh server -c 'cat > /data/secrets.env && chmod 600 /data/secrets.env' < BACKUP/secrets.env
  docker compose -f docker-compose.prod.yml start server
  ```
  Without `secrets.env` the restore still works; enter the email password and
  the Tailscale credential again in Settings.

**Releasing (maintainers):** bump the version in `backend/pyproject.toml`,
`web/package.json` and the `WRINKLEBYTE_VERSION` default in
`docker-compose.prod.yml`, commit, merge to `main` once CI is green, then
push a tag: `git tag vX.Y.Z && git push github vX.Y.Z`. The
[`Release images`](.github/workflows/release.yml) workflow checks the tag
matches all three versions, builds the `trend-tend-server` image natively on
amd64 and arm64 runners, and publishes it to Docker Hub and GHCR (one-time setup is in that
file's header). `scripts/build-release-images.sh --push` does the same from a
maintainer's machine and remains the manual fallback.

## Quickstart (Docker, local development)

The fastest way to get the full stack running locally for development. This
stack uses published default passwords, `DEV_MODE`, and source bind-mounts
with hot reload, so **don't expose it beyond your own machine**. Use the
production stack above for that.

```bash
cp .env.example .env    # optional: only needed to change ports or set SMTP
docker compose up --build
```

This brings up PostgreSQL, the backend API (applying migrations automatically on start), and the web app's dev server:

- Backend: `http://localhost:8000`
- Web app: `http://localhost:5173`

Confirm the backend's up:

```bash
curl http://localhost:8000/health
# {"status":"ok"}
```

If port 8000 or 5173 is already taken on your machine, add `BACKEND_HOST_PORT=<port>` and/or `WEB_HOST_PORT=<port>` to a root `.env` file (Compose reads it automatically) — containers still listen on their normal ports internally, only the host-side mapping changes.

The `web` container runs Vite's dev server with your `web/` directory bind-mounted, so edits on the host hot-reload inside the container — there's no separate `npm install`/`npm run dev` step needed for the Docker path. It proxies `/api/...` to the `backend` container directly over the Compose network (`VITE_API_PROXY_TARGET`, set in `docker-compose.yml`), independent of whatever `BACKEND_HOST_PORT` you chose.

To run the web app directly on the host instead (outside Docker), see [`web/README.md`](web/README.md) — it needs `VITE_API_PROXY_TARGET` pointed at the backend's *host* port (via a `web/.env` file) since `localhost` inside a container and `localhost` on your host are different things.

## Manual setup (without Docker for the backend)

See [`backend/README.md`](backend/README.md) for running the API directly against a local Postgres, and [`web/README.md`](web/README.md) for the web app. Both READMEs also cover running the test suites.

## Administering a self-hosted instance

The first account ever registered on an instance automatically becomes its **instance admin** — separate from a household's "owner" role, since one instance can host many independent households but has only one set of instance-wide settings (SMTP relay, and visibility into every household). An instance admin gets an "All households" panel and SMTP config in the web app's Settings page, and can promote other users to instance admin from there too.

Locked out, or need to act before any admin exists? `backend/scripts/reset-password.sh` resets a user's password directly against the database, no email required — see [`backend/README.md`](backend/README.md#admin-operations) for usage and for the direct-database fallback to promote the very first admin on a fresh instance.

## Releasing

Version bump, tag, published images and release notes: [`RELEASING.md`](RELEASING.md).

## CI

Every pull request and push to `main` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml): `ruff`, Alembic migrations against an empty database, the full `pytest` suite against Postgres, `oxlint` + type-check + PWA build, a gitleaks secret scan of the full history, REUSE licensing compliance, and `scripts/smoke-test-prod.sh --build`.

### Local git hooks

The same fast checks can also run before you commit or push, so failures show up before CI. `scripts/setup-git-hooks.sh` installs local git hooks (tracked in `.githooks/`, copied into `.git/hooks/` since that directory itself isn't version-controlled) that gate commits/pushes:

```bash
scripts/setup-git-hooks.sh   # one-time, per clone
```

- **`pre-commit`** — fast checks only (`ruff` for backend, `oxlint` + `tsc` for web), scoped to whichever of `backend/`/`web/` you actually staged changes in.
- **`pre-push`** — the full backend `pytest` suite and web `npm run build` (type-check + PWA build), unconditionally, since pushes are much less frequent than commits.

Both prefer the running docker-compose stack, then a local `backend/.venv` / `web/node_modules`, and fail if neither can run the check (set `SKIP_HOOK_TOOLING=1` to accept the risk). Bypass either with `--no-verify` if you really need to; CI still runs everything on the pull request.

## Testing

- **Backend**: `cd backend && pytest` — runs against a real (disposable, auto-created/dropped) PostgreSQL database. See [`backend/README.md`](backend/README.md) for details.
- **Web**: `cd web && npm run build` (type-checks and builds, including the PWA service worker) — see [`web/README.md`](web/README.md) for the offline/PWA-specific verification checklist.

## License

Copyright © 2026 WrinkleByte LLC. The backend and web app are licensed
under the **GNU Affero General Public License, version 3 only**
(`AGPL-3.0-only`) — see [LICENSE](LICENSE). In short: you may use, run,
modify, and redistribute this code, including commercially. If you
distribute a modified version, or let other people use a modified
version over a network (for example, as a hosted service), you must make
your modified source code available to them under the same license.

The **names and logos** "WrinkleByte" and "Trend & Tend" are not covered
by the code license — see [TRADEMARKS.md](TRADEMARKS.md). The native
iOS/Android apps are separate, proprietary products and are not part of
this repository.

Contributions are welcome under the terms in
[CONTRIBUTING.md](CONTRIBUTING.md), which require signing the
[Contributor License Agreement](CLA.md).
