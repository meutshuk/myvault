#!/usr/bin/env bash
# Nightly PostgreSQL backup for the MyVault operator stack.
#
# Dumps the bundled `db` container, compresses, encrypts with age to your public key,
# keeps the newest KEEP files locally, and optionally copies the file off the machine.
# The data is ciphertext already; the encryption protects the account list and metadata.
#
#   BACKUP_AGE_RECIPIENT   required  age public key ("age1..."); keep the private key elsewhere
#   BACKUP_DIR             optional  default: ./backups next to the repo
#   BACKUP_KEEP            optional  files to keep locally, default 14
#   BACKUP_UPLOAD_CMD      optional  command run with the file path as $1, e.g.
#                                    'rclone copy "$1" b2:myvault-backups/'
#
# Restore: see docs/SELF_HOSTING.md ("Backups and restore").
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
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

# -T: no TTY, so it works from cron/systemd. pipefail stops a failed dump being kept.
docker compose exec -T db pg_dump -U myvault --no-owner --clean --if-exists myvault \
  | gzip -9 \
  | age -r "$BACKUP_AGE_RECIPIENT" -o "$tmp"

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
