#!/usr/bin/env bash
# GitHub-hosted server job only. Import its short-lived Caddy root for Chromium.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
[[ "${GITHUB_REPOSITORY:-}" == dima2689/icase.crm && "${GITHUB_JOB:-}" == server ]]
[[ "${OWNER_EMAIL:-}" == owner@ci.icase.test ]]
root=/usr/local/share/ca-certificates/icase-ci.crt
test -s "$root"
sudo apt-get install -y -qq libnss3-tools >/dev/null
npx playwright install --with-deps chromium
for db in "$HOME/.pki/nssdb" "$HOME/.local/share/pki/nssdb"; do
  mkdir -p "$db"
  if [[ ! -e "$db/cert9.db" ]]; then certutil -N --empty-password -d "sql:$db"; fi
  certutil -A -d "sql:$db" -n icase-qa6 -t 'C,,' -i "$root"
done
