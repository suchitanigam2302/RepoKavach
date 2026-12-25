#!/usr/bin/env bash
# Replaces the database with a backup made by backup.sh. Everything that was added since is lost.
# Usage: bash deploy/restore.sh backups/repokavach-….archive.gz
# On a new server, first put the old .env.production in place: the backup is of no use without its ENCRYPTION_KEY.
set -euo pipefail
file=$(realpath "${1:?Give the backup file}")
cd "$(dirname "$0")/.."
compose() { docker compose -f compose.prod.yml --env-file "${SETTINGS:-.env.production}" "$@"; }
# Checked first, so that a damaged file cannot leave an empty database behind.
gzip -t "$file" || { echo "This file is not a backup, or it is damaged. Nothing was changed." >&2; exit 1; }

if [ "${YES:-}" != 1 ]; then
  read -r -p "This replaces all data of RepoKavach with $(basename "$file"). Type RESTORE to go on: " answer
  [ "$answer" = RESTORE ] || { echo "Nothing was changed."; exit 1; }
fi
compose up -d --wait mongo
compose stop api worker
bash deploy/backup.sh "$PWD/backups/before-restore" # in case it was the wrong file
compose exec -T mongo sh -c 'printf "password: \"%s\"\n" "$MONGO_INITDB_ROOT_PASSWORD" > /tmp/dump.yml'
# Collections made since the backup would otherwise stay.
compose exec -T mongo sh -c 'mongosh --quiet repokavach --eval "db.getSiblingDB(\"admin\").auth(process.env.MONGO_INITDB_ROOT_USERNAME, process.env.MONGO_INITDB_ROOT_PASSWORD); db.dropDatabase().ok || quit(1)"' > /dev/null
compose exec -T mongo sh -c 'mongorestore --quiet --config /tmp/dump.yml -u "$MONGO_INITDB_ROOT_USERNAME" --authenticationDatabase admin --archive --gzip' < "$file"
compose up -d
echo "Restored $(basename "$file")."
