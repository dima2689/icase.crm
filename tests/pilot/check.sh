#!/usr/bin/env bash
# Synthetic database only. Does not accept a DB URL or a preexisting container.
set -euo pipefail
cd "$(dirname "$0")/../.."
scratch=$(mktemp -d)
cid=$(docker run --pull=never --rm --network none --label icase=pilot-fixture -d -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18-alpine)
cleanup() { docker stop "$cid" >/dev/null; rm -rf "$scratch"; }
trap cleanup EXIT
for _ in {1..60}; do
  if docker exec "$cid" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
  sleep 1
done
sql() {
  local db=$1
  shift
  docker exec -i "$cid" psql -U postgres -d "$db" -XqAt -v ON_ERROR_STOP=1 "$@"
}
sql postgres -c 'create database baseline'
sql postgres -c 'alter database baseline set search_path=public,extensions'
sql baseline -f - < tests/pilot/prelude.sql
# Use real application schema, RPCs and grants. Platform services are stand-ins.
{
  echo 'begin;'
  cat db/schema.sql
  echo
  echo 'commit;'
  for f in db/migrations/*.sql; do
    [[ "$f" < db/migrations/0037 ]] || break
    echo 'begin;'
    cat "$f"
    echo
    echo 'commit;'
  done
} | sql baseline -f - > "$scratch/base"
sql baseline -c "insert into customers(name) values('QA before migration')"
docker exec "$cid" pg_dump -U postgres -Fc baseline > "$scratch/before.dump"
sql baseline -f - < db/tests/fingerprint.sql > "$scratch/before"
sql postgres -c 'create database restored'
sql postgres -c 'alter database restored set search_path=public,extensions'
docker exec -i "$cid" pg_restore -U postgres --exit-on-error -d restored < "$scratch/before.dump"
sql restored -f - < db/tests/fingerprint.sql > "$scratch/restored"
cmp "$scratch/before" "$scratch/restored"
test "$(sql restored -c "select count(*) from customers where name='QA before migration'")" = 1
echo "PASS pre-upgrade dump/restore and schema fingerprint"
{
  for f in db/migrations/*.sql db/always/*.sql; do
    if [[ "$f" == db/migrations/* && "$f" < db/migrations/0037 ]]; then continue; fi
    echo 'begin;'
    cat "$f"
    echo
    echo 'commit;'
  done
} | sql restored -f - > "$scratch/upgraded"
test "$(sql restored -c "select count(*) from customers where name='QA before migration'")" = 1
for suite in point_with_warehouse pos_warehouse crm_workflows market_prices market_collector pilot_integrity; do
  sql restored -f - < "db/tests/$suite.sql" > "$scratch/$suite"
  echo "PASS $suite"
done
for db in tenant_a tenant_b raceqa; do
  sql postgres -c "create database $db template restored"
  sql postgres -c "alter database $db set search_path=public,extensions"
done

# Competing first logins. Await a real in-flight transaction instead of relying on sleep order.
sql raceqa -c "insert into auth.users(id) values ('bad50000-0000-4000-8000-000000000001'),('bad50000-0000-4000-8000-000000000002')"
sql raceqa -c "update auth.users set email=id::text||'@shop.test',email_confirmed_at=now(),raw_app_meta_data=jsonb_build_object('icase_owner',true)"
claim="begin;set local role authenticated;set local request.jwt.claim.sub="
sql raceqa -c "$claim'bad50000-0000-4000-8000-000000000001'; select claim_owner('First');select pg_sleep(4);commit" < /dev/null &
pid=$!
for _ in {1..30}; do
  waiting=$(sql raceqa -c "select count(*) from pg_stat_activity where datname='raceqa' and wait_event='PgSleep'")
  if [[ "$waiting" = 1 ]]; then break; fi
  sleep 0.1
done
test "$waiting" = 1
if sql raceqa -c "$claim'bad50000-0000-4000-8000-000000000002'; select claim_owner('Second');commit" 2>"$scratch/race"; then exit 1; fi
wait "$pid"
grep -q 'Владелец уже назначен' "$scratch/race"
test "$(sql raceqa -c "select count(*) from staff where role='owner'")" = 1
echo "PASS competing first logins, one owner"

# Each test company has its own DB. No production URL, billing or external provider.
for db in tenant_a tenant_b; do
  sed -e 's/^rollback;$/commit;/' -e "s/Компания QA/$db/g" -e "s/Тестовый кабель/$db/g" db/tests/pilot_integrity.sql | sql "$db" -f -
done
for db in tenant_a tenant_b; do
  test "$(sql "$db" -c 'select shop_name from settings where id=1')" = "$db"
  test "$(sql "$db" -c "select name from products where name in ('tenant_a','tenant_b')")" = "$db"
  test "$(sql "$db" -c "select sum(total) from sales")" = '223.45'
  test "$(sql "$db" -c "select qty from stock join products p on p.id=product_id where name='$db'")" = 3
  echo "PASS $db after new connection, two sales, total 223.45, stock 3"
done
# Storage fixture has the same policies as the app. No real file or signed URL.
sql tenant_a -f - <<'SQL'
insert into storage.objects(bucket_id,name) select 'repair-photos',id::text||'/test.jpg' from repairs;
begin;
set local role authenticated;
set local request.jwt.claim.sub='bad50000-0000-4000-8000-000000000003';
do $$
begin
  assert (select count(*)=1 from storage.objects);
  assert not exists(select from storage.objects where split_part(name,'/',1) not in (select id::text from repairs));
  begin
    insert into storage.objects(bucket_id,name) values('repair-photos','other/test.jpg');
    raise exception 'Foreign file accepted';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub='bad50000-0000-4000-8000-000000000004';
do $$ begin assert (select count(*)=2 from storage.objects); end $$;
rollback;
SQL
sql tenant_a -f - < db/tests/pilot_serial.sql
echo "PASS IMEI seller sale and return, both foreign paths denied, serial cost"
sql tenant_a -f - < db/tests/pilot_returns.sql
echo "PASS transfer of seller, cost snapshot, review, one refund, device retained"
echo "PASS storage policies, master one repair, manager two"
docker exec "$cid" pg_dump -U postgres -Fc tenant_a > "$scratch/live-test.dump"
sql postgres -c 'create database recovered'
docker exec -i "$cid" pg_restore -U postgres --exit-on-error -d recovered < "$scratch/live-test.dump"
for rel in settings staff points warehouses sales sale_items sale_payments cash_ops shifts stock stock_movements repairs repair_history units; do
  check="select md5(string_agg(row_to_json(t)::text,'|' order by row_to_json(t)::text)) from $rel t"
  test "$(sql tenant_a -c "$check")" = "$(sql recovered -c "$check")"
done
echo "PASS post-upgrade restore, 14 relations match"
if [[ -n "${PILOT_PYTHON:-}" ]]; then
  for db in company_a company_b; do
    sql postgres -c "create database $db template restored"
    sql postgres -c "alter database $db set search_path=public,extensions"
    sql "$db" -c "insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values('bad50000-0000-4000-8000-000000000001','owner@shop.test',now(),jsonb_build_object('icase_owner',true))"
  done
  PILOT_QA_CONTAINER="$cid" "$PILOT_PYTHON" tests/ui/pilot_bridge.py
fi
