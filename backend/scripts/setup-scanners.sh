#!/usr/bin/env bash
# Downloads the official scanners (Windows, run in Git Bash) and checks their published checksums.
# Usage: bash scripts/setup-scanners.sh /e/osec-tools      then set SCANNER_DIR=E:/osec-tools in .env
set -euo pipefail
dir=${1:?Give a target folder}
mkdir -p "$dir"/{dl,trivy,gitleaks,rules}; cd "$dir"
get() {
  local urls url sums want have
  urls=$(curl -sf "https://api.github.com/repos/$1/releases/latest" | grep browser_download_url | cut -d'"' -f4)
  url=$(grep -iE "$2" <<<"$urls" | head -1); sums=$(grep -iE 'checksums\.txt$' <<<"$urls" | head -1)
  curl -sfL -o "dl/$3.zip" "$url"; curl -sfL -o "dl/$3.sum" "$sums"
  want=$(grep "$(basename "$url")\$" "dl/$3.sum" | awk '{print $1}'); have=$(sha256sum "dl/$3.zip" | awk '{print $1}')
  [ -n "$want" ] && [ "$want" = "$have" ] || { echo "$1: checksum mismatch" >&2; exit 1; }
  unzip -qo "dl/$3.zip" -d "$3"; echo "$1 ready"
}
get aquasecurity/trivy 'windows-64bit\.zip$' trivy
get gitleaks/gitleaks 'windows_x64\.zip$' gitleaks
[ -d py ] || python -m venv py
py/Scripts/python -m pip install -q --disable-pip-version-check semgrep bandit; echo "semgrep and bandit ready"
curl -sfL -o rules/default.yaml https://semgrep.dev/c/p/default; echo "rules ready"
