#!/usr/bin/env bash
# Saves the whole database to one file, while RepoKavach keeps running.
# Usage: bash deploy/backup.sh [folder]        Every night, with cron: 0 2 * * * cd /opt/repokavach && bash deploy/backup.sh /mnt/backups
# Keeps the newest 14 (KEEP=30 for more). Copy them to another computer: a backup on the same disk is lost with it.
set -euo pipefail
cd "$(dirname "$0")/.."
folder=${1:-backups}
keep=${KEEP:-14}
[[ "$keep" =~ ^[1-9][0-9]*$ ]] || { echo "KEEP must be a number" >&2; exit 1; }
compose() { docker compose -f compose.prod.yml --env-file "${SETTINGS:-.env.production}" "$@"; }

umask 077 # the file holds password hashes, email addresses and findings
mkdir -p "$folder"
file="$folder/repokavach-$(date -u +%Y%m%d-%H%M%S).archive.gz"
trap 'rm -f "$file.part"' EXIT
# The password stays inside the container, out of the list of processes of the server.
compose exec -T mongo sh -c 'printf "password: \"%s\"\n" "$MONGO_INITDB_ROOT_PASSWORD" > /tmp/dump.yml && mongodump --quiet --config /tmp/dump.yml -u "$MONGO_INITDB_ROOT_USERNAME" --authenticationDatabase admin --db repokavach --archive --gzip' > "$file.part"
# Read it back completely before calling it a backup.
gzip -t "$file.part"
mv "$file.part" "$file"
echo "Saved $file ($(du -h "$file" | cut -f1))"

find "$folder" -maxdepth 1 -name 'repokavach-*.archive.gz' | sort -r | tail -n +"$((keep + 1))" | while read -r old; do rm -f -- "$old"; done
