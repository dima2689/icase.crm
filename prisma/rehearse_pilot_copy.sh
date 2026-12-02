#!/usr/bin/env bash
# Copy only the point inventory into a short-lived PostgreSQL database.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
point=${1:?Specify the source point UUID}
actor=${2:?Specify the source owner UUID}
[[ $point =~ ^[0-9a-f-]{36}$ && $actor =~ ^[0-9a-f-]{36}$ ]] || exit 2
work=$(mktemp -d)
copy_db="icase_inventory_rehearsal_${work##*.}"
created=0

psql_db() {
  docker exec -i supabase-db psql -U postgres -d "$1" -XqAt -v ON_ERROR_STOP=1 "${@:2}"
}
cleanup() {
  if [ "$created" = 1 ]; then
    psql_db postgres -c "DROP DATABASE \"$copy_db\"" || printf >&2 'Remove disposable database %s manually.\n' "$copy_db"
  fi
  rm -rf "$work"
}
trap cleanup EXIT
[[ $copy_db =~ ^icase_inventory_rehearsal_[a-zA-Z0-9]+$ ]] || exit 2
umask 077

# Build the full point snapshot in one read-only transaction. Customers, sales and finances are outside this trial.
psql_db postgres -v point="$point" -v actor="$actor" > "$work/source.csv" <<'SQL'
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
  SELECT jsonb_build_object(
    'points', (SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'cash_wh',cash_wh,'service_wh',service_wh,'is_active',is_active)) FROM point),
    'warehouses', (SELECT jsonb_agg(jsonb_build_object('id',id,'point_id',point_id,'is_active',is_active)) FROM warehouses),
    'staff', (SELECT jsonb_agg(jsonb_build_object('id',id,'full_name',full_name,'point_id',point_id,'role',role,'is_active',is_active)) FROM public.staff WHERE id = :'actor'::uuid),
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

psql_db postgres -c "CREATE DATABASE \"$copy_db\" TEMPLATE template0"
created=1
for migration in "$here"/migrations/*/migration.sql; do
  psql_db "$copy_db" -f - < "$migration" >/dev/null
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
CREATE TEMP TABLE source_snapshot(body jsonb);
COPY source_snapshot FROM STDIN WITH (FORMAT csv);
SQL
  cat "$work/source.csv"
  printf '\\.\n'
  for table in points warehouses staff categories products stock units; do
    printf "INSERT INTO public.%s SELECT r.* FROM source_snapshot s CROSS JOIN LATERAL jsonb_populate_recordset(NULL::public.%s, nullif(s.body->'%s', 'null'::jsonb)) r;\n" "$table" "$table" "$table"
  done
} | psql_db "$copy_db" -f -
psql_db "$copy_db" -v point="$point" -v actor="$actor" -f - < "$here/rehearse_pilot_inventory.sql"
