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
# A previous release ran a now-removed block of 0043. Simulate its signature
# and failing INSERT only in a disposable copy. Compare body and grants.
sql postgres -c "create database drift0043 template restored"
sql postgres -c "alter database drift0043 set search_path=public,extensions"
sql restored -f - < db/tests/fingerprint.sql > "$scratch/expected-sale"
# Reapplying the forward repair must preserve all policies and the schema.
sql restored -1 -f - < db/migrations/0079_restore_repair_services_staff_read.sql
sql restored -f - < db/tests/fingerprint.sql > "$scratch/after-policy-replay"
cmp "$scratch/expected-sale" "$scratch/after-policy-replay"
sql drift0043 -f - <<'SQL'
drop function public.create_sale(uuid,uuid,jsonb,jsonb,numeric,text,numeric,text,sale_channel);
create function public.create_sale(p_wh uuid,p_customer uuid,p_items jsonb,p_payments jsonb,
  p_total numeric,p_imei text,p_repair numeric,p_note text,p_channel sale_channel)
returns uuid language plpgsql set search_path = public, pg_temp as $$
begin
  insert into sales(repair_charge) values (p_repair);
  return null;
end $$;
SQL
sql drift0043 -1 -f - < db/migrations/0066_restore_sale.sql
sql drift0043 -f - < db/tests/fingerprint.sql > "$scratch/repaired-sale"
cmp "$scratch/expected-sale" "$scratch/repaired-sale"
sql drift0043 -f - < db/tests/pos_warehouse.sql > "$scratch/sale-after-upgrade"
echo "PASS repair installed 0043, matching schema and checkout"
for suite in point_with_warehouse pos_warehouse retail_availability single_shop crm_workflows store_cards inventory shipments unit_identity market_prices market_collector pilot_integrity; do
  sql restored -f - < "db/tests/$suite.sql" > "$scratch/$suite"
  echo "PASS $suite"
done
# Only the disposable PostgreSQL instance sees the draft functions. Roll back even the DDL.
{
  echo 'begin;'
  cat proposals/phase3/transactions.sql
  echo
  cat tests/pilot/phase3_fixture.sql
  cat tests/pilot/phase3.sql
} | sql restored -f - > "$scratch/phase3"
sql restored -f - < db/tests/fingerprint.sql > "$scratch/after-phase3"
cmp "$scratch/expected-sale" "$scratch/after-phase3"
echo "PASS phase 3 transactions and original schema fingerprint"
{
  echo 'begin;'
  cat tests/pilot/phase3_fixture.sql
  cat tests/pilot/phase5.sql
} | sql restored -f - > "$scratch/phase5"
sql restored -f - < db/tests/fingerprint.sql > "$scratch/after-phase5"
cmp "$scratch/expected-sale" "$scratch/after-phase5"
echo "PASS phase 5 scoped operation contracts and rollback"

for db in tenant_a tenant_b raceqa exchangeqa checkoutqa; do
  sql postgres -c "create database $db template restored"
  sql postgres -c "alter database $db set search_path=public,extensions"
done

# A second disposable clone is needed for independent sessions to see the same rows.
# The container is network-isolated and destroyed on exit. No connection outside the fixture.
sql checkoutqa -1 -f - < proposals/phase3/transactions.sql
sql checkoutqa -1 -f - < tests/pilot/phase3_fixture.sql
sql checkoutqa -f - > "$scratch/stock-race" <<'SQL'
begin;
set local role authenticated;
set local request.jwt.claim.sub='bad55000-0000-4000-8000-000000000001';
select save_stock_document(null,
  jsonb_build_object('type','in','wh_to','bad55000-0000-4000-8000-000000000020','request_id',gen_random_uuid()),
  '[{"product_id":"bad55000-0000-4000-8000-000000000031","qty":1,"cost":50,"new_units":[{"serial_no":"QARACE12345"}]}]'::jsonb,true);
commit;
SQL
cashier="begin; set local role authenticated; set local statement_timeout='25s'; set local request.jwt.claim.sub="
primary_actor="$cashier'bad55000-0000-4000-8000-000000000001';"
other_actor="$cashier'bad55000-0000-4000-8000-000000000002';"
sale_request="bad55000-0000-4000-8000-000000000071"
checkout_args="'bad55000-0000-4000-8000-000000000010',current_shift('bad55000-0000-4000-8000-000000000010'),
  jsonb_build_object('p_wh','bad55000-0000-4000-8000-000000000020',
  'p_items',jsonb_build_array(jsonb_build_object('product_id','bad55000-0000-4000-8000-000000000031',
     'unit_id',(select id from units where serial_no='QARACE12345'),'qty',1,'price',100)),
  'p_payments',jsonb_build_array(jsonb_build_object('method','cash','amount',100)))"
checkout_call="select icase3_checkout('$sale_request',$checkout_args)"
sql checkoutqa -c "$primary_actor $checkout_call; select pg_sleep(6); commit" </dev/null > "$scratch/first-sale" &
first_checkout=$!
for _ in {1..50}; do
  sleeping=$(sql checkoutqa -c "select count(*) from pg_stat_activity where datname='checkoutqa' and wait_event='PgSleep'")
  if [[ "$sleeping" = 1 ]]; then break; fi
  sleep 0.1
done
test "$sleeping" = 1
sql checkoutqa -c "$primary_actor $checkout_call; commit" </dev/null > "$scratch/repeated-sale" &
same_checkout=$!
sql checkoutqa -c "$other_actor select icase3_checkout(gen_random_uuid(),$checkout_args); commit" </dev/null > "$scratch/other-sale" 2>&1 &
other_checkout=$!
for _ in {1..40}; do
  blocked=$(sql checkoutqa -c "select count(*) from pg_stat_activity where datname='checkoutqa' and wait_event_type='Lock'")
  if [[ "$blocked" = 2 ]]; then break; fi
  sleep 0.1
done
wait "$first_checkout"
wait "$same_checkout"
if wait "$other_checkout"; then echo "Competing sale succeeded" >&2; exit 1; fi
if ! grep -q 'нет в наличии на складе' "$scratch/other-sale"; then
  head -n 2 "$scratch/other-sale" >&2
  exit 1
fi
echo "Competing transactions waiting on locks: $blocked"
test "$blocked" = 2
test "$(head -n 1 "$scratch/first-sale")" = "$(cat "$scratch/repeated-sale")"
test "$(sql checkoutqa -c "select count(*) from sales")" = 1
test "$(sql checkoutqa -c "select count(*) from pos_register_requests where kind='sale'")" = 1
test "$(sql checkoutqa -c "select count(*) from units where serial_no='QARACE12345' and status='sold'")" = 1
test "$(sql checkoutqa -c "select count(*) from cash_ops where type='sale' and amount=100")" = 1
echo "PASS simultaneous retry and competing checkout for a single serial"

sed 's/^rollback;$/commit;/' db/tests/single_shop.sql | sql exchangeqa -f - > "$scratch/checkout"
# Node 24 strip-only mode cannot load the TypeScript parameter properties of WooSyncService.
node --experimental-transform-types tests/pilot/shop-exchange.mjs "$cid"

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

# Two concurrent orders for the only retail item. Both orders must survive,
# but one must wait. A concurrent cash sale cannot consume the reservation.
sql raceqa -c "insert into points(id,name) values ('bad55000-0000-4000-8000-000000000010','Race');
  insert into warehouses(id,name,point_id) values ('bad55000-0000-4000-8000-000000000020','Race','bad55000-0000-4000-8000-000000000010');
  insert into products(id,name,price) values ('bad55000-0000-4000-8000-000000000030','Race item',100);
  insert into customers(id,name) values ('bad55000-0000-4000-8000-000000000040','Race');
  insert into shifts(point_id,num,open_cash) values ('bad55000-0000-4000-8000-000000000010','Race',0);
  insert into stock_movements(product_id,warehouse_id,type,qty,ref) values ('bad55000-0000-4000-8000-000000000030','bad55000-0000-4000-8000-000000000020','in',1,'Race')"
operator="$claim'bad50000-0000-4000-8000-000000000001';"
reserve="select preorder_create(jsonb_build_object('point_id','bad55000-0000-4000-8000-000000000010','product_id','bad55000-0000-4000-8000-000000000030','customer_id','bad55000-0000-4000-8000-000000000040','price',100))"
sql raceqa -c "$operator $reserve; select pg_sleep(3);commit" < /dev/null &
pid=$!
for _ in {1..30}; do
  waiting=$(sql raceqa -c "select count(*) from pg_stat_activity where datname='raceqa' and wait_event='PgSleep'")
  if [[ "$waiting" = 1 ]]; then break; fi
  sleep 0.1
done
test "$waiting" = 1
sql raceqa -c "$operator $reserve; commit" < /dev/null &
other=$!
if sql raceqa -c "$operator select create_sale('bad55000-0000-4000-8000-000000000020',null,
  jsonb_build_array(jsonb_build_object('product_id','bad55000-0000-4000-8000-000000000030','price',100,'qty',1)),
  jsonb_build_array(jsonb_build_object('method','cash','amount',100)));commit" 2>"$scratch/reserve"; then exit 1; fi
wait "$pid"
wait "$other"
grep -q 'в резерве по предзаказу' "$scratch/reserve"
test "$(sql raceqa -c "select string_agg(status,',' order by status) from preorders")" = arrived,waiting
test "$(sql raceqa -c 'select count(*) from sales')" = 0
echo "PASS competing retail holds and sale, one reservation"

# One free unit across two warehouses. Both registers see their own stock,
# but the second sale must observe the first commit and leave one unit held.
sql raceqa -c "$operator select preorder_cancel(id,0,'cash','QA') from preorders where status='waiting';commit"
sql raceqa -c "insert into warehouses(id,name,point_id) values ('bad55000-0000-4000-8000-000000000021','Race 2','bad55000-0000-4000-8000-000000000010');
  insert into stock_movements(product_id,warehouse_id,type,qty,ref) values ('bad55000-0000-4000-8000-000000000030','bad55000-0000-4000-8000-000000000021','in',1,'Race 2')"
sale_args="null,jsonb_build_array(jsonb_build_object('product_id','bad55000-0000-4000-8000-000000000030','price',100,'qty',1)),jsonb_build_array(jsonb_build_object('method','cash','amount',100))"
sql raceqa -c "$operator select create_sale('bad55000-0000-4000-8000-000000000020',$sale_args);select pg_sleep(3);commit" < /dev/null &
pid=$!
for _ in {1..30}; do
  waiting=$(sql raceqa -c "select count(*) from pg_stat_activity where datname='raceqa' and wait_event='PgSleep'")
  if [[ "$waiting" = 1 ]]; then break; fi
  sleep 0.1
done
test "$waiting" = 1
sql raceqa -c "$operator select save_stock_document(null,jsonb_build_object('type','inventory','wh_to','bad55000-0000-4000-8000-000000000020'),
  jsonb_build_array(jsonb_build_object('product_id','bad55000-0000-4000-8000-000000000030','expected',1,'counted',1)),true);commit" < /dev/null 2>"$scratch/stale" &
count_pid=$!
if sql raceqa -c "$operator select create_sale('bad55000-0000-4000-8000-000000000021',$sale_args);commit" 2>"$scratch/two_sales"; then exit 1; fi
wait "$pid"
if wait "$count_pid"; then exit 1; fi
grep -q 'изменился' "$scratch/stale"
test "$(sql raceqa -c "select count(*) from stock_docs where type='inventory'")" = 0
echo "PASS concurrent count cannot restore a sold item"
grep -q 'в резерве по предзаказу' "$scratch/two_sales"
test "$(sql raceqa -c 'select count(*) from sales')" = 1
test "$(sql raceqa -c "select sum(qty) from stock where product_id='bad55000-0000-4000-8000-000000000030'")" = 1
echo "PASS concurrent sales at different warehouses respect the pooled hold"

# Two independent receipts for two of the remaining three units. Neither document
# closes the order by itself; the second must recheck the partial balance.
sql raceqa -c "insert into purchase_orders(id,wh_id,status) values ('bad55000-0000-4000-8000-000000000050','bad55000-0000-4000-8000-000000000020','sent');
  insert into purchase_order_lines(po_id,product_id,qty) select id,'bad55000-0000-4000-8000-000000000030',3 from purchase_orders"
receipt="select save_stock_document(null,jsonb_build_object('type','in','wh_to','bad55000-0000-4000-8000-000000000020','po_id','bad55000-0000-4000-8000-000000000050'),
  jsonb_build_array(jsonb_build_object('product_id','bad55000-0000-4000-8000-000000000030','qty',2,'cost',10)),true)"
sql raceqa -c "$operator $receipt;select pg_sleep(3);commit" < /dev/null &
pid=$!
for _ in {1..30}; do
  waiting=$(sql raceqa -c "select count(*) from pg_stat_activity where datname='raceqa' and wait_event='PgSleep'")
  if [[ "$waiting" = 1 ]]; then break; fi
  sleep 0.1
done
test "$waiting" = 1
if sql raceqa -c "$operator $receipt;commit" 2>"$scratch/receipt"; then exit 1; fi
wait "$pid"
grep -q 'сверх остатка' "$scratch/receipt"
test "$(sql raceqa -c 'select received from purchase_order_lines')" = 2
test "$(sql raceqa -c 'select count(*) from stock_docs where po_id is not null')" = 1
test "$(sql raceqa -c "select sum(qty) from stock where product_id='bad55000-0000-4000-8000-000000000030'")" = 3
echo "PASS concurrent receipts, only one posted against the order"

# Restore a second preorder after the earlier cancellation. Dispatch and a sale
# compete for it; duplicate receipts must serialize on the manifest.
sql raceqa -c "$operator $reserve;commit"
test "$(sql raceqa -c "select count(*) from preorders where status='arrived'")" = 2
parcel="'bad62000-0000-4000-8000-000000000123'"
contents="jsonb_build_object('src','bad55000-0000-4000-8000-000000000020','dst','bad55000-0000-4000-8000-000000000021',
  'lines',jsonb_build_array(jsonb_build_object('product','bad55000-0000-4000-8000-000000000030','qty',1,'codes','[]'::jsonb)))"
sql raceqa -c "$operator select shipment_action($parcel,0,'request',$contents);select shipment_action($parcel,1,'pack',$contents);commit"
for stage in send receive; do
  if [[ $stage == send ]]; then
    operation="select shipment_action($parcel,2,'send','{}')"
    competing="select create_sale('bad55000-0000-4000-8000-000000000020',$sale_args)"
  else
    operation="select shipment_action($parcel,3,'receive',$contents)"
    competing=$operation
  fi
  sql raceqa -c "$operator $operation;select pg_sleep(3);commit" < /dev/null &
  pid=$!
  for _ in {1..30}; do
    waiting=$(sql raceqa -c "select count(*) from pg_stat_activity where datname='raceqa' and wait_event='PgSleep'")
    if [[ "$waiting" = 1 ]]; then break; fi
    sleep 0.1
  done
  test "$waiting" = 1
  if sql raceqa -c "$operator $competing;commit" 2>"$scratch/$stage"; then exit 1; fi
  wait "$pid"
done
grep -q 'в резерве по предзаказу' "$scratch/send"
grep -q 'Перемещение изменилось' "$scratch/receive"
test "$(sql raceqa -c "select sum(qty) from stock where product_id='bad55000-0000-4000-8000-000000000030'")" = 3
test "$(sql raceqa -c "select count(*) from stock_movements where ref like 'МП-%'")" = 2
echo "PASS competing sale, shipment and duplicate receipt"

# Different product and warehouse locks cannot prevent this cross-field race.
sql raceqa -c "insert into products(id,name,track_serial) values
  ('bad65000-0000-4000-8000-000000000031','Race phone',true),('bad65000-0000-4000-8000-000000000032','Race other',true)"
incoming="select save_stock_document(null,jsonb_build_object('type','in','wh_to',"
sql raceqa -c "$operator $incoming 'bad55000-0000-4000-8000-000000000020'),
  '[{\"product_id\":\"bad65000-0000-4000-8000-000000000031\",\"qty\":1,\"new_units\":[{\"imei\":\"490154203237518\",\"imei2\":\"356938035643809\"}]}]',true);select pg_sleep(3);commit" < /dev/null &
pid=$!
for _ in {1..30}; do
  waiting=$(sql raceqa -c "select count(*) from pg_stat_activity where datname='raceqa' and wait_event='PgSleep'")
  if [[ "$waiting" = 1 ]]; then break; fi
  sleep 0.1
done
test "$waiting" = 1
if sql raceqa -c "$operator $incoming 'bad55000-0000-4000-8000-000000000021'),
  '[{\"product_id\":\"bad65000-0000-4000-8000-000000000032\",\"qty\":2,\"new_units\":[{\"serial_no\":\"QA-ROLLBACK\"},{\"serial_no\":\"356938035643809\"}]}]',true);commit" 2>"$scratch/labels"; then exit 1; fi
wait "$pid"
grep -q 'Повтор IMEI / S/N' "$scratch/labels"
test "$(sql raceqa -c "select count(*) from units where product_id::text like 'bad65000-%'")" = 1
test "$(sql raceqa -c "select count(*) from stock_doc_lines where product_id::text like 'bad65000-%'")" = 1
test "$(sql raceqa -c "select count(*) from stock_movements where product_id::text like 'bad65000-%'")" = 1
test "$(sql raceqa -c "select sum(qty) from stock where product_id::text like 'bad65000-%'")" = 1
echo 'PASS concurrent IMEI 2 and S/N receipts, entire conflicting receipt rolled back'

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
sql tenant_a -f - < db/tests/receipt_return.sql
echo "PASS receipt, repurchase, partial and full returns, resale and defect"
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
