# Self-hosting MyVault

The sync backend is a FastAPI service backed by PostgreSQL. It is zero-knowledge:
it stores ciphertext plus structural metadata, and can never decrypt a vault.

## Quick start

```bash
cp .env.example .env
# set POSTGRES_PASSWORD and a random JWT_SECRET (openssl rand -base64 32)
docker compose up -d --build
```

The API applies database migrations on start (`alembic upgrade head`), then serves
on port 8000. Check it with `curl http://<host>:8000/health`.

## Reaching it from your desktop

The desktop app talks to a sync server baked in at build time. Set
`MYVAULT_SYNC_URL` in `.env` (or the environment) before building the app; the
default when unset is `http://127.0.0.1:8000`.

```bash
cp .env.example .env
# MYVAULT_SYNC_URL=https://vault.example.com
pnpm build
```

- **Reverse proxy with TLS (recommended).** Put Caddy or nginx in front and point
  it at `api:8000`, then build with `MYVAULT_SYNC_URL=https://vault.example.com`.
  Only expose the proxy; keep `API_BIND=127.0.0.1`.
- **Direct over the LAN.** Set `API_BIND=0.0.0.0` and build with
  `MYVAULT_SYNC_URL=http://<host>:8000`. Traffic is encrypted payloads plus
  bearer tokens, but it is still plain HTTP; prefer TLS.

## Using your own PostgreSQL

Set `DATABASE_URL` in `.env` to your server and start only the API:

```bash
DATABASE_URL=postgresql+asyncpg://myvault:secret@192.168.1.50:5432/myvault
docker compose up -d --no-deps api
```

`--no-deps` skips the bundled `postgres` service. Migrations run against your
database on start.

## Inspecting the data (DBeaver and friends)

The bundled PostgreSQL is published on the host:

```
POSTGRES_BIND=127.0.0.1   # default; reaches it only from the host
# POSTGRES_BIND=0.0.0.0   # reach it from your LAN (then use your Mac's DBeaver)
```

Connect with host `<host>`, port `5432`, database `myvault`, user `myvault`, and
your `POSTGRES_PASSWORD`. If you do not want to expose Postgres, tunnel it:

```bash
ssh -L 5432:127.0.0.1:5432 <host>
```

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
docker compose exec postgres pg_dump -U myvault myvault > backup.sql
docker compose pull && docker compose up -d --build   # update
```

## Migrations

Applied automatically on container start. To run manually:

```bash
docker compose exec api alembic upgrade head
```
