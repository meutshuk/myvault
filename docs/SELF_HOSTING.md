# Operating the MyVault backend

This is the operator guide for the hosted backend. Users only install the desktop
app; you run one instance of this service for everyone. It is zero-knowledge, so
operating it centrally does not expose user data.

The sync backend is a FastAPI service backed by PostgreSQL. It stores ciphertext
plus structural metadata and can never decrypt a vault.

The repo ships only the API container. Point it at a PostgreSQL server you run (a
Proxmox VM, another host, or a managed instance).

## Quick start

```bash
cp .env.example .env
# set DATABASE_URL to your PostgreSQL server and a random JWT_SECRET
#   openssl rand -base64 32
docker compose up -d --build
```

The API applies database migrations on start (`alembic upgrade head`), then serves
on port 8000. Check it with `curl http://<host>:8000/health`.

## Database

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

## Cloudflare Tunnel (home server)

No port-forwarding and no certificate setup: Cloudflare terminates TLS with a
publicly trusted certificate, so the desktop app validates it out of the box.
Keep the API on localhost (the default `API_BIND=127.0.0.1`) and point a tunnel
at it:

```bash
cloudflared tunnel create myvault
cloudflared tunnel route dns myvault vault.example.com
```

`~/.cloudflared/config.yml`:

```yaml
tunnel: myvault
credentials-file: /root/.cloudflared/<tunnel-id>.json
ingress:
  - hostname: vault.example.com
    service: http://127.0.0.1:8000
  - service: http_status:404
```

```bash
cloudflared tunnel run myvault
```

Set `TRUST_PROXY=true` in `.env` so rate limits key on the real client IP
(`CF-Connecting-IP`), then build the desktop app with
`MYVAULT_SYNC_URL=https://vault.example.com`. If `cloudflared` runs on a separate
container or VM from the API, point the tunnel at the API's LAN address instead
and firewall it to the tunnel connector.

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
pg_dump -U myvault myvault > backup.sql   # run on the PostgreSQL host
docker compose pull && docker compose up -d --build   # update
```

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

## Email verification (optional)

Off by default. Turn it on to require users to confirm their email before an
account is created, and to allow master-password hints:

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

There is no password reset: with zero-knowledge storage the server cannot recover
a vault. `POST /api/v1/auth/hint` emails the stored hint, if one was set.
