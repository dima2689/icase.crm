#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export BACKUP_DIR=$tmp/copies ICASE_ENV=$tmp/noenv SB_DIR=$tmp/sb BACKUP_PASSPHRASE=test-only
export PATH="$tmp:$PATH"
cat > "$tmp/docker" <<'DOCKER'
#!/usr/bin/env bash
if [ "$1" = ps ] && [ "$DB" = empty ]; then echo supabase-db;fi
DOCKER
chmod +x "$tmp/docker"
for DB in down empty;do
 export DB
 bash "$ROOT/deploy/backup.sh" --local --tag pre-first >"$tmp/log"
 if bash "$ROOT/deploy/backup.sh" --local --tag pre-next --required >"$tmp/log" 2>&1;then echo "unexpected success";exit 1;fi
 grep -q 'обязатель' "$tmp/log" || { cat "$tmp/log"; exit 1; }
 echo "$DB: initial install OK, existing install stopped"
done
