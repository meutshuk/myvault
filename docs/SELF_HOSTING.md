# Operating the MyVault backend

This is the operator guide for the hosted backend. Users only install the desktop
app; you run one instance of this service for everyone. It is zero-knowledge, so
operating it centrally does not expose user data.

The sync backend is a FastAPI service backed by PostgreSQL. It stores ciphertext
plus structural metadata and can never decrypt a vault.

The compose file runs three containers: the API, PostgreSQL (named volume, never
published) and `cloudflared`, which publishes the API on your own domain without
opening any port on your router. Each of `db` and `tunnel` is a compose profile, so
you can swap in your own PostgreSQL or your own reverse proxy instead.

## Quick start (mini PC + Cloudflare Tunnel)

1. In Cloudflare, with your domain's DNS on Cloudflare: **Zero Trust > Networks >
   Tunnels > Create a tunnel > Cloudflared**. On "Public hostname" add
   `sync.example.com` (a name you will keep forever, see below) with service
   `HTTP` and URL `api:8000`. Copy the tunnel token.
2. On the mini PC (Docker with the compose plugin installed):

```bash
git clone <your repo> /opt/myvault && cd /opt/myvault
cp .env.example .env
chmod 600 .env
#   openssl rand -base64 32          -> JWT_SECRET
#   openssl rand -base64 24 | tr -d '/+='   -> POSTGRES_PASSWORD
# also paste CLOUDFLARE_TUNNEL_TOKEN, and set the SMTP_* lines (sign-up emails a code)
docker compose up -d --build
```

3. From a phone on cellular data: `curl https://sync.example.com/health`.

The API applies database migrations on start (`alembic upgrade head`). The `api`
container publishes `127.0.0.1:8000` only, for local checks; the tunnel reaches it
over the compose network.

## Quick start (existing server with Dockhand, NPM and shared PostgreSQL)

If the server already runs a shared PostgreSQL, Nginx Proxy Manager (NPM) and a
Cloudflare Tunnel that sends your hostnames to NPM, run only the API with
`docker-compose.shared.yml`. It joins the existing Docker network (default `backend`),
publishes no port, and is reached as `myvault-api:8000`.

1. **Database.** On the shared PostgreSQL create a limited role and database (not the
   superuser):

   ```sql
   CREATE ROLE myvault LOGIN PASSWORD '<random>' NOSUPERUSER NOCREATEDB NOCREATEROLE;
   CREATE DATABASE myvault OWNER myvault;
   REVOKE CONNECT ON DATABASE myvault FROM PUBLIC;
   ```

2. **Dockhand.** Create a stack from Git (this repository), compose file
   `docker-compose.shared.yml`, and set these variables (secret: the first three):

   | Variable | Value |
   | --- | --- |
   | `JWT_SECRET` | `openssl rand -base64 32` |
   | `MYVAULT_DB_PASSWORD` | the role's password |
   | `SMTP_PASSWORD` | your mail provider's key |
   | `PUBLIC_BASE_URL` | `https://sync.example.com` |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_FROM`, `SMTP_STARTTLS` | your provider |

   Optional: `SHARED_NETWORK` (default `backend`), `DB_HOST` (default `postgres`).
   No `.env` file is needed; every setting is listed in the compose file.

3. **NPM.** Add a proxy host `sync.example.com` -> scheme `http`, host `myvault-api`,
   port `8000`. Leave SSL off if Cloudflare terminates TLS. NPM allows large uploads by
   default (`client_max_body_size 2000m;` in its nginx.conf; check yours with
   `docker exec npm grep -rn client_max_body_size /etc/nginx/nginx.conf`), so 10 MiB
   attachments pass; add `client_max_body_size 12m;` under Advanced only if yours is lower.
   If your tunnel sends `*.example.com` to NPM already, no tunnel change is needed.
4. **Cloudflare.** Keep Cloudflare Access off this hostname: the apps cannot sign in
   through it, and make sure no wildcard Access rule covers it.
5. **Check.** `curl https://sync.example.com/health` from outside your network.

The API applies its migrations on start.

**A second stack for MyVault Beta.** The beta app (`docs/RELEASING.md`) needs a server of its own, so
unreleased server code never reaches real vaults. Keep the real stack on the `main` branch.

1. On the shared PostgreSQL:

   ```sql
   CREATE ROLE myvault_beta LOGIN PASSWORD '<random>' NOSUPERUSER NOCREATEDB NOCREATEROLE;
   CREATE DATABASE myvault_beta OWNER myvault_beta;
   REVOKE CONNECT ON DATABASE myvault_beta FROM PUBLIC;
   ```

2. In Dockhand, create a stack from Git on the `develop` branch with compose file
   `docker-compose.beta.yml`. Set the same variables as above, with a **new** `JWT_SECRET`, the new
   role's `MYVAULT_DB_PASSWORD`, and `PUBLIC_BASE_URL` as the beta address.
3. In NPM, add a proxy host such as `sync-beta.example.com` -> `http`, `myvault-api-beta`, `8000`.
4. Check `https://sync-beta.example.com/health`, then set the repository variable
   `MYVAULT_BETA_SYNC_URL` to that address.

The address needs exactly one label before the domain: Cloudflare's free certificate does not cover
`beta.sync.example.com`.

*On a Docker host of its own* (another Proxmox container, say), the stack is the same: it runs only the
API and joins a network called `backend`. Give that host the rest first. In Dockhand, add it as a second
environment through its agent, [Hawser](https://github.com/Finsys/hawser), and deploy the stack there.

```bash
docker network create backend
docker run -d --name postgres --restart unless-stopped --network backend \
  -e POSTGRES_USER=myvault_beta -e POSTGRES_DB=myvault_beta -e POSTGRES_PASSWORD='<random>' \
  -v pgdata:/var/lib/postgresql/data postgres:16-alpine
docker run -d --name cloudflared --restart unless-stopped --network backend \
  -e TUNNEL_TOKEN='<token>' cloudflare/cloudflared:latest tunnel --no-autoupdate run
```

That makes the role and database, so skip step 1. Instead of step 3, give the new tunnel the public
hostname `sync-beta.example.com` -> `HTTP`, `myvault-api-beta:8000`.

**Backups on this setup.** Run `deploy/backup.sh` from the host with
`BACKUP_PG_CONTAINER=postgres` (see the script header). A layout that survives Dockhand
redeploys, because the Dockhand clone is not a stable place for scripts:

```bash
apt install age
install -d -m 700 /opt/myvault-backup /var/backups/myvault
age-keygen -o key.txt          # copy key.txt OFF the server, then shred it here
install -m 755 deploy/backup.sh /opt/myvault-backup/backup.sh
# /opt/myvault-backup/backup.env (chmod 600):
#   BACKUP_AGE_RECIPIENT=age1...   BACKUP_DIR=/var/backups/myvault   BACKUP_KEEP=14
#   BACKUP_PG_CONTAINER=postgres   BACKUP_PG_USER=myvault   BACKUP_PG_DB=myvault
#   BACKUP_PG_PASSWORD_FILE=/root/myvault-db-password
```

Use the units in `deploy/` with `Environment=BACKUP_ENV_FILE=/opt/myvault-backup/backup.env`
and `ExecStart=/opt/myvault-backup/backup.sh`. Backups on the same disk do not survive
that disk failing: set `BACKUP_UPLOAD_CMD` to copy them off the machine. Restore the
newest file into a scratch Postgres at least once to prove it works:

```bash
docker run -d --name restore-test -e POSTGRES_PASSWORD=x postgres:17
age -d -i key.txt /var/backups/myvault/myvault-<date>.sql.gz.age | gunzip \
  | docker exec -i restore-test psql -U postgres -q
```

## Why the sync URL is baked into the apps

The desktop app, the Android app and the browser extension are built with one fixed
server address (`MYVAULT_SYNC_URL`) and never let a person type a different one. That
is deliberate: an editable server address is a phishing vector (a person could be
talked into pointing their vault at an attacker's server).

What is fixed is the **hostname**, not the machine. `sync.example.com` is a DNS name
you control, so you can move the backend to a new mini PC or a VPS by moving the
tunnel, and no client needs a new build. Only losing the domain would. So: pick the
hostname once, renew the domain for several years with auto-renew on, and use that
name only for the sync API.

## Database

With the `db` profile (the default in `.env.example`) the database and role are
created for you from `POSTGRES_PASSWORD`; there is nothing to do. The rest of this
section is only for **your own PostgreSQL server** (remove `db` from
`COMPOSE_PROFILES`).

Create a database and role for MyVault on your PostgreSQL server:

```sql
CREATE ROLE myvault LOGIN PASSWORD 'secret';
CREATE DATABASE myvault OWNER myvault;
```

Then set `DATABASE_URL` in `.env`:

```
DATABASE_URL=postgresql+asyncpg://myvault:secret@192.168.1.50:5432/myvault
```

The server must accept connections from the Docker host. On PostgreSQL that means
`listen_addresses` includes the interface clients connect to and `pg_hba.conf`
allows the MyVault user from the Docker host's address; reload or restart
PostgreSQL after editing. Prefer a private network or TLS between the API and the
database.

## Reaching it from your desktop

The desktop app talks to a sync server baked in at build time. Set
`MYVAULT_SYNC_URL` in `.env` (or the environment) before building the app; the
default when unset is `http://127.0.0.1:8000`.

```bash
cp .env.example .env
# MYVAULT_SYNC_URL=https://vault.example.com
pnpm build
```

- **Cloudflare Tunnel (recommended for a home server).** Expose the API without
  opening any ports; see the next section.
- **Reverse proxy with TLS.** Put Caddy or nginx in front and point it at
  `api:8000`, then build with `MYVAULT_SYNC_URL=https://vault.example.com`. Only
  expose the proxy; keep `API_BIND=127.0.0.1`.
- **Direct over the LAN.** Set `API_BIND=0.0.0.0` and build with
  `MYVAULT_SYNC_URL=http://<host>:8000`. Traffic is encrypted payloads plus
  bearer tokens, but it is still plain HTTP; prefer TLS.

## Cloudflare Tunnel details

Cloudflare terminates TLS with a publicly trusted certificate, so the apps validate it
out of the box, and nothing is forwarded on your router. Cloudflare sees only what the
server stores (ciphertext, tokens), never a vault in plaintext.

- Keep SSL/TLS mode on **Full** (the hop to `cloudflared` is inside the compose network).
- `TRUST_PROXY=true` (the `.env.example` default) makes rate limits use the real client
  IP from `CF-Connecting-IP`. Turn it off if the API is ever reachable without the tunnel.
- Do not put Cloudflare Access on the sync hostname: the apps cannot sign in to it.
- Optional: a Cloudflare rate-limiting rule on `/api/v1/auth/*` as a second layer.
- The free plan accepts uploads up to 100 MB, above the 10 MiB attachment limit.

Using your own reverse proxy instead of the tunnel: remove `tunnel` from
`COMPOSE_PROFILES`, point the proxy at `127.0.0.1:8000` and build the apps with your
`https://` URL. A tunnel you manage by file (`config.yml`) rather than by token works
too, running `cloudflared` outside compose.

## Running it on a mini PC

The weak points of a single home machine are power, disk and updates, not the URL:

- **Boots on its own.** BIOS "restore on AC power loss: power on"; Docker enabled at
  boot (`systemctl enable docker`); the compose services use `restart: unless-stopped`.
  Test it once by pulling the plug.
- **Power and network.** A small UPS, wired Ethernet, a static LAN address.
- **Updates.** `unattended-upgrades` (or your distro's equivalent) for the OS; for the
  stack: `git pull && docker compose pull cloudflared db && docker compose up -d --build`.
- **Access.** SSH keys only, password login off, no inbound firewall rules needed.
- **Monitoring.** An external check (UptimeRobot, Better Stack) on
  `https://sync.example.com/health`, so you hear about an outage before users do.
- **Backups.** Below. One machine means one disk failure away from losing the server
  copy of everyone's synced data; the apps keep local vaults, but do not rely on that.

## Backups and restore

`deploy/backup.sh` dumps the database, compresses it, encrypts it with
[age](https://github.com/FiloSottile/age) and prunes old files; set it up once:

```bash
sudo apt install age                      # or: brew install age
age-keygen -o ~/myvault-backup.key        # keep this file OFF the mini PC
# put the printed "age1..." public key in .env:  BACKUP_AGE_RECIPIENT=age1...
# optional off-machine copy, e.g.:  BACKUP_UPLOAD_CMD='rclone copy "$1" b2:myvault-backups/'
./deploy/backup.sh                        # try it by hand first
sudo cp deploy/myvault-backup.{service,timer} /etc/systemd/system/   # edit the path in the .service
sudo systemctl enable --now myvault-backup.timer
```

Restore into a fresh database (this drops and recreates the tables in the dump):

```bash
age -d -i ~/myvault-backup.key backups/myvault-<date>.sql.gz.age \
  | gunzip | docker compose exec -T db psql -U myvault -d myvault -q
```

Do a restore into a scratch database before you need it, and check that the row counts
in `users` and `items` match. Keep at least one copy off the mini PC.

## Building the browser extension for your server

The extension's server address is fixed when it is built (it is not a setting and is
never typed into the extension). Build it once for your own URL:

```bash
WXT_MYVAULT_SYNC_URL=https://vault.example.com pnpm extension:build           # Chrome, Brave, Edge
WXT_MYVAULT_SYNC_URL=https://vault.example.com pnpm extension:build:firefox   # Firefox
WXT_MYVAULT_SYNC_URL=https://vault.example.com pnpm extension:zip             # store package
```

Use an `https://` URL for anything but local testing. The extension talks to the API
with its own host permission, so `CORS_ORIGINS` does not need to change. Load the
`apps/extension/.output/chrome-mv3` folder unpacked (chrome://extensions, Developer
mode) or install the zip from a store listing of your own.

## Inspecting the data (DBeaver and friends)

Connect DBeaver (or `psql`) to your PostgreSQL server with the credentials from
`DATABASE_URL`.

What you will see — and why it matters:

- `users`: email, argon2 hash of the derived **auth key**, KDF params, and the
  **wrapped vault key**. No master password, nothing that can unwrap the vault
  without the master password.
- `items`: `ciphertext` (`bytea`) and `nonce`, plus `item_type`, `version`,
  `deleted`, `updated_at`. The ciphertext is opaque AES-256-GCM output; titles,
  usernames, hostnames, and SSH keys are all inside it.
- `devices`: one row per signed-in device with a hashed refresh token; revoke
  from the app (Account → Devices) or by setting `revoked = true`.

If you can read a password, hostname, or key in DBeaver, that is a bug — file it.

## Operations

```bash
docker compose logs -f api          # API logs (never contain secrets)
./deploy/backup.sh                  # encrypted dump (see Backups and restore)
git pull && docker compose pull --ignore-buildable && docker compose up -d --build   # update
curl https://sync.example.com/health   # {"status":"ok","version":"0.3.0"}
```

The version is also the tag of the API's image (`myvault-api:0.3.0`), so Dockhand and
`docker ps` show it. If `/health` shows an older number, or none, after a sync, the old
container is still running: check that the stack follows the right branch, then redeploy it
with a build.

## Migrations

Applied automatically on container start. To run manually:

```bash
docker compose exec api alembic upgrade head
```

## Attachments

Files attached to items are stored encrypted in the same PostgreSQL database
(`attachments` table), so `pg_dump` and your database disk grow with them. The
server cannot read them. Two limits apply, both set in `.env`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAX_ATTACHMENT_BYTES` | `10485760` (10 MiB) | Largest file one attachment may hold |
| `ATTACHMENT_QUOTA_BYTES` | `104857600` (100 MiB) | Everything one account may store |

A file over the limit, or an upload that would pass the quota, is refused with
`413` (`attachment_too_large` or `quota_exceeded`). Raising a limit takes effect on
restart. Lowering the quota does not delete anything an account already holds.

If you put your own reverse proxy in front of the API, let request bodies reach at
least the file limit: nginx stops at 1 MB unless you set `client_max_body_size 11m;`.
Cloudflare Tunnel allows far more than this.

## Rate limits

The API limits requests per client IP in a 60-second window: 15 for the
credential routes (`/api/v1/auth/login`, `prelogin`, `register`), 120 for token
refresh, and 1200 for everything else. `/health` is exempt. Exceeding a limit
returns `429` with a `Retry-After` header.

Set `TRUST_PROXY=true` behind a reverse proxy or Cloudflare Tunnel so the client
IP is read from `CF-Connecting-IP` / `X-Forwarded-For`. Tune the defaults with
`RATE_LIMIT_AUTH`, `RATE_LIMIT_REFRESH`, `RATE_LIMIT_DEFAULT`, and
`RATE_LIMIT_WINDOW_SECONDS`, or disable with `RATE_LIMIT_ENABLED=false`. Counters
are in-memory: they reset on restart and are not shared across replicas.

## Email verification

On by default (`REQUIRE_EMAIL_VERIFICATION=true`): users confirm their email before an
account is created, and master-password hints are allowed. That needs SMTP. Without it
the compose file does not print codes to the logs (`DEV_CONSOLE_MAILER=false`), so
sign-up fails closed. For local development, set `DEV_CONSOLE_MAILER=true` to read
codes in `docker compose logs api`, or `REQUIRE_EMAIL_VERIFICATION=false`.

```
REQUIRE_EMAIL_VERIFICATION=true
PUBLIC_BASE_URL=https://vault.example.com
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=apikey
SMTP_PASSWORD=change-me
SMTP_FROM="MyVault <vault@example.com>"
```

Any SMTP provider works — Resend, Brevo, and SendGrid all have free tiers, and a
Gmail app password works for low volume. The API emails a 6-digit code (valid for
10 minutes) and serves two plain pages: `/register` to request a code and
`/verify` (the emailed link) to display it. Users then enter the code in the
desktop app, which is where the master password and optional hint are set — the
web page never sees them.

## Deleting accounts

People delete their own account in the app, at once, or at `/delete-account`, where an emailed
link confirms it and the account goes 7 days later. The API checks for due accounts when it starts
and every hour. This needs working SMTP and a correct `PUBLIC_BASE_URL`, which the links are
built from.

```
DELETION_GRACE_DAYS=7
BACKUP_RETENTION_DAYS=14    # only the number the page shows; keep it true to your backups
```

A restored backup brings back accounts that were deleted after it was made. Delete them again:
the notices in the sent mail say which.

There is no password reset: with zero-knowledge storage the server cannot recover
a vault. `POST /api/v1/auth/hint` emails the stored hint, if one was set.
