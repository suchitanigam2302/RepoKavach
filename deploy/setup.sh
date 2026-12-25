#!/usr/bin/env bash
# Prepares a Linux server for compose.prod.yml: writes .env.production with new secrets, gets the Semgrep rules and builds the images.
# Usage: sudo bash deploy/setup.sh repokavach.company.com
# Safe to run again: existing settings are kept.
set -euo pipefail
cd "$(dirname "$0")/.."
settings=.env.production

if [ ! -f "$settings" ]; then
  site=${1:?Give the domain name of this server, such as repokavach.company.com}
  [[ "$site" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Give only the domain name, without https://" >&2; exit 1; }
  secret() { od -An -tx1 -N32 /dev/urandom | tr -d ' \n'; }
  umask 077
  cat > "$settings" <<END
# Settings of the production server. Keep a copy of this file in a safe place, apart from the backups:
# without ENCRYPTION_KEY, stored integration secrets and two-factor logins cannot be read.
SITE_ADDRESS=$site
MONGO_PASSWORD=$(secret)
JWT_ACCESS_SECRET=$(secret)
ENCRYPTION_KEY=$(secret)
SCANNER_DIR=${SCANNER_DIR:-/srv/repokavach-tools}
DOCKER_GID=${DOCKER_GID:-$(stat -c %g /var/run/docker.sock)}

# Required: your mail server. Accounts are confirmed by email.
SMTP_URL=${SMTP_URL:-}
MAIL_FROM=RepoKavach <no-reply@$site>

# Plan of new organizations: free, team, business or unlimited
DEFAULT_PLAN=${DEFAULT_PLAN:-free}

# Optional, explained in .env.example
GITHUB_APP_SLUG=
GITHUB_APP_CLIENT_ID=
GITHUB_APP_CLIENT_SECRET=
GITHUB_APP_PRIVATE_KEY=
GITHUB_APP_WEBHOOK_SECRET=
GEMINI_API_KEY=
END
  umask 022
  echo "Wrote $settings"
fi

read_setting() { sed -n "s/^$1=//p" "$settings" | tail -1; }
tools=$(read_setting SCANNER_DIR)
mkdir -p "$tools/rules" "$tools/work"
rules="$tools/rules/default.yaml"
if [ ! -s "$rules" ]; then
  curl -fsSL -o "$rules.new" https://semgrep.dev/c/p/default
  mv "$rules.new" "$rules"
  echo "Downloaded the Semgrep rules. Their license allows internal use, but not selling scans to others."
fi
chown -R 1000:1000 "$tools" # the user inside the containers

docker build -t osec-scanners:1 backend/scanner
docker compose -f compose.prod.yml --env-file "$settings" build

[ -n "$(read_setting SMTP_URL)" ] || echo "Next: fill in SMTP_URL in $settings."
echo "Start it with: docker compose -f compose.prod.yml --env-file $settings up -d"
