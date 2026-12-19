#!/usr/bin/env bash
# Dedicated offline network. No host ports, real mailboxes, CRM URLs or inherited keys.
set -euo pipefail
cd "$(dirname "$0")/../.."
net="pilot-auth-$(openssl rand -hex 6)"
jwt=$(openssl rand -hex 32)
docker network create --internal --subnet "10.241.$((RANDOM % 254)).0/28" "$net" >/dev/null
cleanup() {
  docker rm -f "$net-test" "$net-rest" "$net-auth" "$net-db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null
}
trap cleanup EXIT
start() {
  local service=$1
  shift
  docker run --pull=never --network "$net" --network-alias "$service" --name "$net-$service" -d "$@" >/dev/null
}
sql() {
  docker exec -i "$net-db" psql -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"
}
start db -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18-alpine
for _ in {1..60}; do
  if docker exec "$net-db" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
  sleep 1
done
sql <<'SQL'
create role supabase_auth_admin login;
create schema auth authorization supabase_auth_admin;
alter role supabase_auth_admin set search_path=auth;
alter database postgres set search_path=public,extensions;
SQL
start auth -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://auth:9999 \
  -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL=postgres://supabase_auth_admin@db/postgres \
  -e GOTRUE_SITE_URL=http://shop.test -e GOTRUE_JWT_SECRET="$jwt" -e GOTRUE_JWT_AUD=authenticated \
  -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_JWT_ADMIN_ROLES=service_role \
  -e GOTRUE_DISABLE_SIGNUP=true -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=false \
  supabase/gotrue:v2.197.0
# auth.users exists before GoTrue finishes replacing auth.uid(). Wait for
# its HTTP server before applying the CRM fixture to the same schema.
docker run --rm -i --pull=never --network "$net" python:3.12-alpine python - <<'READY'
import time
from urllib.request import urlopen

for _ in range(30):
    try:
        with urlopen("http://auth:9999/health", timeout=1) as response:
            if response.status == 200:
                break
    except OSError:
        pass
    time.sleep(1)
else:
    raise SystemExit("GoTrue did not finish starting")
READY
{
  echo 'begin;'
  sed -e '/^create schema auth;/d' -e '/^create table auth.users/d' -e '/^create function auth[.]/d' tests/pilot/prelude.sql
  cat <<'SQL'
create or replace function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
$$;
create role authenticator login noinherit;
grant anon,authenticated to authenticator;
SQL
  cat db/schema.sql
  echo
  echo 'commit;'
  for f in db/migrations/*.sql db/always/*.sql; do
    echo 'begin;'
    cat "$f"
    echo
    echo 'commit;'
  done
} | sql -f - >/dev/null
start rest -e PGRST_DB_URI=postgres://authenticator@db/postgres -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$jwt" postgrest/postgrest:v14.18
docker run -i --pull=never --network "$net" --name "$net-test" -e JWT_SECRET="$jwt" \
  python:3.12-alpine python -u - <tests/pilot/auth.py
