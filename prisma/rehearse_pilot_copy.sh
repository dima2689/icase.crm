#!/usr/bin/env bash
# Read a restored source copy and write only inside a fresh, offline container.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
usage() {
  printf >&2 'Usage: %s --check-source <restored-source-container>\n' "$0"
  printf >&2 '       %s --site-reserve <restored-source-container> <point-uuid>\n' "$0"
  printf >&2 '       %s <restored-source-container> <point-uuid> <actor-uuid>\n' "$0"
}
deny_source() { printf >&2 'Rehearsal source refused: %s\n' "$1"; return 3; }
check_source() {
  local ref=$1 info id running network networks none ports publish_all label privileged pid inherited mounts type volume dest volume_info users
  [[ $ref =~ ^[[:alnum:]][[:alnum:]_.-]*$ ]] || { deny_source 'invalid container reference'; return 3; }
  info=$(docker container inspect --format '{{.Id}}|{{.State.Running}}|{{.HostConfig.NetworkMode}}|{{len .NetworkSettings.Networks}}|{{if index .NetworkSettings.Networks "none"}}yes{{end}}|{{len .HostConfig.PortBindings}}|{{.HostConfig.PublishAllPorts}}|{{index .Config.Labels "icase.rehearsal"}}|{{.HostConfig.Privileged}}|{{.HostConfig.PidMode}}|{{if .HostConfig.VolumesFrom}}yes{{end}}|{{len .Mounts}}|{{range .Mounts}}{{.Type}}|{{.Name}}|{{.Destination}}{{end}}' "$ref") ||
    { deny_source 'cannot inspect container'; return 3; }
  IFS='|' read -r id running network networks none ports publish_all label privileged pid inherited mounts type volume dest <<< "$info"
  if [[ ! $id =~ ^[0-9a-f]{64}$ || $running != true || $network != none || $networks != 1 || $none != yes ||
        $ports != 0 || $publish_all != false || $label != source || $privileged != false || -n $pid || -n $inherited ||
        $mounts != 1 || $type != volume || ! $volume =~ ^[[:alnum:]][[:alnum:]_.-]*$ ||
        $dest != /var/lib/postgresql/data ]]; then
    deny_source 'use a running labelled offline source with one dedicated PostgreSQL data volume'
    return 3
  fi
  volume_info=$(docker volume inspect --format '{{.Driver}}|{{if .Options}}configured{{end}}|{{index .Labels "icase.rehearsal"}}' "$volume") ||
    { deny_source 'cannot inspect source volume'; return 3; }
  [[ $volume_info == 'local||source' ]] ||
    { deny_source 'source volume must be a separately labelled local volume without driver options'; return 3; }
  users=$(docker ps --all --quiet --no-trunc --filter "volume=$volume") ||
    { deny_source 'cannot verify source volume users'; return 3; }
  [[ $users == "$id" ]] || { deny_source 'source volume is shared with another container'; return 3; }
  printf '%s\n' "$id"
}

if [[ $# == 2 && $1 == --check-source ]]; then
  check_source "$2" >/dev/null || exit 3
  printf '%s\n' 'Offline rehearsal source topology verified; archive scope and freshness are separate checks.'
  exit 0
fi
uuid='^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
if [[ ${1:-} == --site-reserve ]]; then
  if [[ $# != 3 || ! $3 =~ $uuid ]]; then usage; exit 2; fi
  source_container=$(check_source "$2") || exit 3
  # Only the one aggregate JSON row is emitted. Do not expose SQL diagnostics
  # from a restored source if its schema is missing, changed or incomplete.
  if ! docker exec -i "$source_container" psql -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 -v point="$3" \
    -f - < "$here/check_pilot_site_reserve.sql" 2>/dev/null; then
    printf >&2 '%s\n' 'Site reserve report unavailable: verify the restored schema and read-only connection; no zero was verified.'
    exit 4
  fi
  exit 0
fi
if [[ $# != 3 ]]; then usage; exit 2; fi
point=$2
actor=$3
[[ $point =~ $uuid && $actor =~ $uuid ]] || exit 2
# Pin the inspected identity, never a name that could be reused after inspection.
source_container=$(check_source "$1") || exit 3
umask 077
work=$(mktemp -d)
copy_container=
# The SQL scripts require this prefix even inside an isolated container.
copy_db=icase_inventory_rehearsal_isolated

source_psql() {
  docker exec -i "$source_container" psql -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"
}
copy_psql() {
  docker exec -i "$copy_container" psql -U postgres -d "$1" -XqAt -v ON_ERROR_STOP=1 "${@:2}"
}
cleanup() {
  if [[ -n $copy_container ]]; then
    docker rm -fv "$copy_container" >/dev/null || {
      printf >&2 'Remove disposable rehearsal container %s and its anonymous volume manually.\n' "$copy_container"
      rm -rf -- "$work"
      return 1
    }
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# Read stock and opening cash at the same instant. Do not copy customers or transaction history.
source_psql -v point="$point" -v actor="$actor" > "$work/source.csv" <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
COPY (
  WITH point AS (SELECT * FROM public.points p WHERE p.id = :'point'::uuid),
  warehouses AS (
    SELECT w.* FROM public.warehouses w JOIN point p ON w.point_id = p.id OR w.id IN (p.cash_wh,p.service_wh)
  ),
  stock AS (SELECT s.* FROM public.stock s JOIN warehouses w ON w.id = s.warehouse_id WHERE s.qty > 0),
  units AS (SELECT u.* FROM public.units u JOIN warehouses w ON w.id = u.warehouse_id WHERE u.status IN ('in_stock','reserved','in_repair')),
  products AS (
    SELECT p.* FROM public.products p WHERE p.id IN (SELECT product_id FROM stock UNION SELECT product_id FROM units)
  )
  , last_shift AS (
    SELECT s.id, s.status, CASE WHEN s.status = 'open' THEN s.open_cash + coalesce((
      SELECT sum(c.amount) FROM public.cash_ops c WHERE c.shift_id = s.id AND c.method = 'cash'
    ),0) ELSE s.counted_cash END amount
    FROM public.shifts s JOIN point p ON p.id = s.point_id
    ORDER BY (s.status = 'open') DESC, s.opened_at DESC, s.id LIMIT 1
  ), local_accounts AS (
    SELECT a.id,a.name,a.kind,a.noncash FROM public.fin_accounts a JOIN point p ON p.id = a.point_id WHERE a.is_active
  ), unapplied AS (
    SELECT o.id, public.preorder_paid(o.num) amount FROM public.preorders o JOIN point p ON p.id = o.point_id
      WHERE o.status IN ('waiting','arrived')
    UNION ALL
    SELECT r.id, public.repair_paid(r.id) FROM public.repairs r JOIN point p ON p.id = r.point_id
      WHERE r.status NOT IN ('done','cancel')
  )
  SELECT jsonb_build_object(
    'pilot_finance',jsonb_build_array(jsonb_build_object(
      'account_id',(SELECT id FROM local_accounts WHERE kind='drawer' ORDER BY id LIMIT 1),
      'account_name',(SELECT name FROM local_accounts WHERE kind='drawer' ORDER BY id LIMIT 1),
      'account_count',(SELECT count(*) FROM local_accounts),
      'opening_rub',CASE WHEN EXISTS (SELECT FROM last_shift) THEN (SELECT amount FROM last_shift) ELSE 0 END,
      'nonzero_advances',(SELECT count(*) FROM unapplied WHERE amount <> 0),
      'shared_accounts',(SELECT count(*) FROM public.fin_accounts WHERE point_id IS NULL AND is_active)
    )),
    'points', (SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'cash_wh',cash_wh,'service_wh',service_wh,'is_active',is_active)) FROM point),
    'warehouses', (SELECT jsonb_agg(jsonb_build_object('id',id,'point_id',point_id,'is_active',is_active)) FROM warehouses),
    'staff', (SELECT jsonb_agg(jsonb_build_object('id',id,'full_name',full_name,'point_id',point_id,'role',role,'is_active',is_active)) FROM public.staff s
       WHERE s.is_active AND (s.point_id IN (SELECT id FROM point) OR (s.point_id IS NULL AND s.role IN ('owner','manager')))),
    'categories', (SELECT jsonb_agg(jsonb_build_object('id',id,'parent_id',parent_id,'name',name)) FROM public.categories),
    'products', (SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'category_id',category_id,'brand',brand,
      'track_serial',track_serial,'condition',condition,'ownership',ownership,'is_archived',is_archived,'sku',sku,'barcode',barcode,
      'memory',memory,'color',color,'attrs',attrs,'price',price,'cost',cost,'min_qty',min_qty)) FROM products),
    'stock', (SELECT jsonb_agg(to_jsonb(s)) FROM stock s),
    'units', (SELECT jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'warehouse_id',warehouse_id,'status',status,
      'condition',condition,'imei',imei,'imei2',imei2,'serial_no',serial_no,'cost',cost,'price',price,
      'battery_health',battery_health,'kit',kit,'created_at',created_at)) FROM units)
  )
) TO STDOUT WITH (FORMAT csv);
ROLLBACK;
SQL

# No shared PostgreSQL cluster, mounted production directory, ports, or network.
# The container is new and removed with its anonymous volumes on exit.
copy_container=$(docker run --detach --network none --label icase.rehearsal=inventory \
  --env POSTGRES_HOST_AUTH_METHOD=trust postgres:17 -c listen_addresses=)
ready=0
for ((attempt=0; attempt<60; attempt++)); do
  # The entrypoint starts a temporary socket during init; wait for the final server.
  if docker exec "$copy_container" sh -ec '[ "$(cat /proc/1/comm)" = postgres ] && pg_isready -q -U postgres'; then
    ready=1
    break
  fi
  sleep 1
done
[[ $ready == 1 ]] || { printf >&2 'Disposable PostgreSQL did not start.\n'; exit 1; }
copy_psql postgres -c "CREATE DATABASE $copy_db TEMPLATE template0"
# Plain PostgreSQL has no Supabase roles. Migrations grant the verification RPC
# to this role when it exists; it cannot log in or connect over a network.
copy_psql "$copy_db" -c "CREATE ROLE authenticated NOLOGIN"
for migration in "$here"/migrations/*/migration.sql; do
  copy_psql "$copy_db" -f - < "$migration" >/dev/null
done

{
  cat <<'SQL'
CREATE TABLE public.points(id uuid, name text, cash_wh uuid, service_wh uuid, is_active boolean);
CREATE TABLE public.warehouses(id uuid, point_id uuid, is_active boolean);
CREATE TABLE public.staff(id uuid, full_name text, point_id uuid, role text, is_active boolean);
CREATE TABLE public.categories(id uuid, parent_id uuid, name text);
CREATE TABLE public.products(id uuid, name text, category_id uuid, brand text, track_serial boolean, condition text,
  ownership text, is_archived boolean, sku text, barcode text, memory text, color text, attrs jsonb, price numeric, cost numeric, min_qty int);
CREATE TABLE public.stock(warehouse_id uuid,product_id uuid,qty int);
CREATE TABLE public.units(id uuid,warehouse_id uuid,product_id uuid,status text,condition text,imei text,imei2 text,serial_no text,
  cost numeric,price numeric,battery_health int,kit text,created_at timestamptz);
CREATE TABLE public.pilot_finance(account_id uuid,account_name text,account_count int,opening_rub numeric,nonzero_advances int,shared_accounts int);
CREATE TEMP TABLE source_snapshot(body jsonb);
COPY source_snapshot FROM STDIN WITH (FORMAT csv);
SQL
  cat "$work/source.csv"
  printf '\\.\n'
  for table in points warehouses staff categories products stock units pilot_finance; do
    printf "INSERT INTO public.%s SELECT r.* FROM source_snapshot s CROSS JOIN LATERAL jsonb_populate_recordset(NULL::public.%s, nullif(s.body->'%s', 'null'::jsonb)) r;\n" "$table" "$table" "$table"
  done
} | copy_psql "$copy_db" -f -
copy_psql "$copy_db" -v point="$point" -v actor="$actor" -v with_finance=1 -v persist_trial=1 -f - < "$here/rehearse_pilot_inventory.sql" > "$work/import.json"
copy_psql "$copy_db" -v point="$point" -v actor="$actor" -f - < "$here/verify_pilot_copy.sql" > "$work/verify.json"
report=$(cat "$work/import.json" "$work/verify.json")
trap - EXIT
cleanup
printf '%s\n' "$report"
