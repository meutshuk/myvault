#!/usr/bin/env bash
# Nightly PostgreSQL backup for the MyVault operator stack.
#
# Dumps the bundled `db` container, compresses, encrypts with age to your public key,
# keeps the newest KEEP files locally, and optionally copies the file off the machine.
# The data is ciphertext already; the encryption protects the account list and metadata.
#
#   BACKUP_AGE_RECIPIENT   required  age public key ("age1..."); keep the private key elsewhere
#   BACKUP_PG_CONTAINER    optional  dump from this running container (e.g. "postgres", a shared
#                                    server) instead of the compose `db` service. Then also set
#                                    BACKUP_PG_USER (default myvault), BACKUP_PG_DB (default
#                                    myvault) and BACKUP_PG_PASSWORD_FILE (file holding the password)
#   BACKUP_ENV_FILE       optional  env file to read, default: .env next to the repo
#   BACKUP_DIR             optional  default: ./backups next to the repo
#   BACKUP_KEEP            optional  files to keep locally, default 14
#   BACKUP_UPLOAD_CMD      optional  command run with the file path as $1, e.g.
#                                    'rclone copy "$1" b2:myvault-backups/'
#
# Restore: see docs/SELF_HOSTING.md ("Backups and restore").
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo"

envfile="${BACKUP_ENV_FILE:-$repo/.env}"
if [ -f "$envfile" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$envfile"
  set +a
fi

: "${BACKUP_AGE_RECIPIENT:?set BACKUP_AGE_RECIPIENT (age public key) in .env or the environment}"
command -v age >/dev/null || { echo "age is not installed (apt install age / brew install age)" >&2; exit 1; }

dir="${BACKUP_DIR:-$repo/backups}"
keep="${BACKUP_KEEP:-14}"
mkdir -p "$dir"
chmod 700 "$dir"

out="$dir/myvault-$(date -u +%Y%m%dT%H%M%SZ).sql.gz.age"
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT

dump() {
  if [ -n "${BACKUP_PG_CONTAINER:-}" ]; then
    : "${BACKUP_PG_PASSWORD_FILE:?set BACKUP_PG_PASSWORD_FILE with BACKUP_PG_CONTAINER}"
    local pw
    pw="$(cat "$BACKUP_PG_PASSWORD_FILE")"
    docker exec -i -e PGPASSWORD="$pw" "$BACKUP_PG_CONTAINER" \
      pg_dump -h 127.0.0.1 -U "${BACKUP_PG_USER:-myvault}" --no-owner --clean --if-exists \
      "${BACKUP_PG_DB:-myvault}"
  else
    # -T: no TTY, so it works from cron/systemd.
    docker compose exec -T db pg_dump -U myvault --no-owner --clean --if-exists myvault
  fi
}

# pipefail stops a failed dump being kept.
dump | gzip -9 | age -r "$BACKUP_AGE_RECIPIENT" -o "$tmp"

[ -s "$tmp" ] || { echo "backup is empty, refusing to keep it" >&2; exit 1; }
mv "$tmp" "$out"
chmod 600 "$out"
echo "wrote $out"

if [ -n "${BACKUP_UPLOAD_CMD:-}" ]; then
  bash -c "$BACKUP_UPLOAD_CMD" _ "$out"
  echo "uploaded $out"
fi

# Prune local copies beyond BACKUP_KEEP (newest first).
# shellcheck disable=SC2012  # names are generated above, no odd characters
ls -1t "$dir"/myvault-*.sql.gz.age 2>/dev/null | tail -n +"$((keep + 1))" | xargs -r rm -f --
