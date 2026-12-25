/** The script that build servers run, served at /ci/client.sh. It needs only bash and curl, and never prints the key. In the text, @{ stands for a dollar sign and {, which JavaScript would read itself. */
export const ciClient = String.raw`#!/usr/bin/env bash
# RepoKavach: scans the commit of this build and fails the build if it does not pass.
# Needs:    REPOKAVACH_URL, REPOKAVACH_API_KEY
# Optional: REPOKAVACH_GATE=policies|new, REPOKAVACH_SARIF=file, REPOKAVACH_TIMEOUT=minutes,
#           REPOKAVACH_REPOSITORY=owner/name, REPOKAVACH_BRANCH, REPOKAVACH_COMMIT
# Exit code: 0 passed, 1 did not pass, 2 no result
set -uo pipefail

stop() { echo "RepoKavach: $*" >&2; exit 2; }
[ -n "@{REPOKAVACH_URL:-}" ] || stop "REPOKAVACH_URL is not set."
[ -n "@{REPOKAVACH_API_KEY:-}" ] || stop "REPOKAVACH_API_KEY is not set."
api="@{REPOKAVACH_URL%/}/api/v1/ci"
gate="@{REPOKAVACH_GATE:-policies}"
repository="@{REPOKAVACH_REPOSITORY:-@{GITHUB_REPOSITORY:-}}"
branch="@{REPOKAVACH_BRANCH:-@{GITHUB_HEAD_REF:-@{GITHUB_REF_NAME:-}}}"
commit="@{REPOKAVACH_COMMIT:-@{GITHUB_SHA:-}}"
[ -n "$commit" ] || commit="$(git rev-parse HEAD 2>/dev/null)"
[ -n "$branch" ] || branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"
[ -n "$repository" ] || repository="$(git config --get remote.origin.url 2>/dev/null | sed -E 's#^.*github\.com[:/]##; s#\.git$##')"
[ -n "$repository" ] && [ -n "$branch" ] && [ "$branch" != HEAD ] && [ -n "$commit" ] || stop "Set REPOKAVACH_REPOSITORY, REPOKAVACH_BRANCH and REPOKAVACH_COMMIT."

body="$(mktemp)" || stop "No temporary file could be made."
trap 'rm -f "$body"' EXIT
# The key goes in through stdin, so other programs on this machine cannot see it in the list of processes.
call() { printf 'header = "Authorization: Bearer %s"\n' "$REPOKAVACH_API_KEY" | curl --config - --silent --show-error --max-time 60 "$@"; }
value() { sed -n "s/^$1=//p" "$body" | tr -d '\r'; }
end=$(( $(date +%s) + @{REPOKAVACH_TIMEOUT:-60} * 60 ))
in_time() { [ "$(date +%s)" -lt "$end" ]; }

echo "RepoKavach: scanning $repository@$branch (@{commit:0:7})"
while :; do
  code="$(call --output "$body" --write-out '%{http_code}' --header 'Accept: text/plain' \
    --data-urlencode "repository=$repository" --data-urlencode "branch=$branch" --data-urlencode "commit=$commit" "$api/scans")" || code=000
  case "$code" in
    20?) break ;;
    409|429|5??|000) in_time || stop "The scan could not start in time (answer $code)." ; sleep 15 ;; # another scan is running, or the server is busy
    *) cat "$body" >&2; echo >&2; stop "The scan could not start (answer $code)." ;;
  esac
done
id="$(value id)"
[ -n "$id" ] || stop "Unexpected answer from the server."
echo "RepoKavach: $(value url)"

state=waiting
while [ "$state" = waiting ]; do
  in_time || stop "$id did not finish in time."
  sleep 10
  code="$(call --output "$body" --write-out '%{http_code}' --header 'Accept: text/plain' "$api/scans/$id?gate=$gate")" || code=000
  case "$code" in
    200) state="$(value state)" ;;
    429|5??|000) ;; # a short outage: ask again
    *) cat "$body" >&2; echo >&2; stop "The result could not be read (answer $code)." ;;
  esac
done
value message

if [ -n "@{REPOKAVACH_SARIF:-}" ] && [ "$state" != error ]; then
  call --fail --output "$REPOKAVACH_SARIF" "$api/scans/$id/sarif" || echo "RepoKavach: the SARIF file could not be written." >&2
fi
case "$state" in
  passed) echo "RepoKavach: passed" ;;
  failed) echo "RepoKavach: did not pass. Details: $(value url)" >&2; exit 1 ;;
  *) exit 2 ;;
esac
`.replaceAll('@{', '${');
