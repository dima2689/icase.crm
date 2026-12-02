-- Run on a separate connection after the disposable rehearsal transaction commits.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = icase_next, pg_catalog, pg_temp;
SELECT set_config('icase.rehearsal_point', :'point', true) AS rehearsal_point \gset
SELECT set_config('icase.rehearsal_actor', :'actor', true) AS rehearsal_actor \gset
DO $check$
DECLARE point uuid := current_setting('icase.rehearsal_point')::uuid;
        actor uuid := current_setting('icase.rehearsal_actor')::uuid;
BEGIN
  IF current_database() !~ '^icase_inventory_rehearsal_[a-zA-Z0-9]+$' THEN
    RAISE EXCEPTION 'Сверка после записи рассчитана на временную базу репетиции';
  END IF;
  IF NOT EXISTS (SELECT FROM "Store" WHERE id=point AND active AND NOT "workflowUiEnabled")
     OR EXISTS (SELECT FROM "CashShift" WHERE "storeId"=point AND "closedAt" IS NULL) THEN
    RAISE EXCEPTION 'Точка должна быть подготовлена с выключенным пилотом и без открытой смены';
  END IF;
  IF NOT EXISTS (SELECT FROM "StoreRole" WHERE "storeId"=point AND "userId"=actor AND role IN ('OWNER','MANAGER')) THEN
    RAISE EXCEPTION 'У ответственного сотрудника отсутствует роль точки';
  END IF;
  IF EXISTS (
    WITH source AS (
      SELECT CASE WHEN s.warehouse_id=p.cash_wh THEN 'SHOWROOM' ELSE 'SERVICE_PARTS' END area,
             s.product_id product,s.qty
      FROM public.stock s JOIN public.points p ON s.warehouse_id IN (p.cash_wh,p.service_wh)
      WHERE p.id=point AND s.qty>0
    ), target AS (
      SELECT w.kind::text area,i.product,sum(i.qty) qty
      FROM (
        SELECT b."warehouseId" warehouse,b."variantId" product,b.remaining qty FROM "BatchStock" b WHERE b.remaining>0
        UNION ALL SELECT u."warehouseId",u."variantId",1 FROM "ProductSerialItem" u
      ) i JOIN "SubWarehouse" w ON w.id=i.warehouse AND w."storeId"=point GROUP BY w.kind,i.product
    )
    SELECT FROM source s FULL JOIN target t USING(area,product) WHERE s.qty IS DISTINCT FROM t.qty
  ) THEN
    RAISE EXCEPTION 'Записанные остатки не совпали по складу и товару';
  END IF;
  IF EXISTS (
    SELECT FROM public.units old JOIN public.points p ON old.warehouse_id IN (p.cash_wh,p.service_wh)
    LEFT JOIN "ProductSerialItem" item ON item.id=old.id
    LEFT JOIN LATERAL (
      SELECT jsonb_object_agg(kind,value) codes FROM "SerialIdentifier" WHERE "serialId"=item.id
    ) ids ON true
    WHERE p.id=point AND old.status='in_stock' AND (
      item.id IS NULL OR
      (old.cost,old.price,old.battery_health) IS DISTINCT FROM (item."purchasePriceRub",item."retailPriceRub",item."batteryHealth")
      OR ids.codes IS DISTINCT FROM jsonb_strip_nulls(jsonb_build_object(
        'IMEI',nullif(trim(old.imei),''),'IMEI2',nullif(trim(old.imei2),''),'SERIAL',nullif(upper(trim(old.serial_no)),'')
      ))
    )
  ) THEN
    RAISE EXCEPTION 'Записанные серийные номера, цены или данные АКБ не совпали';
  END IF;
  IF (SELECT count(*) FROM "Wallet" WHERE "storeId"=point) <> 1 OR EXISTS (
    SELECT FROM public.pilot_finance f LEFT JOIN "Wallet" w ON w.id=f.account_id AND w."storeId"=point AND w.kind='KKT_CASH'
    WHERE w.id IS NULL OR w."openingBalance" IS DISTINCT FROM f.opening_rub
      OR EXISTS (SELECT FROM "LedgerEntry" l WHERE l."walletId"=w.id)
  ) THEN
    RAISE EXCEPTION 'Сумма кассы после записи не совпала либо возникла лишняя проводка';
  END IF;
END
$check$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'actor','role','authenticated')::text,true) AS rehearsal_claims \gset
SELECT public.icase_workspace(:'point'::uuid,'context') AS rehearsal_context \gset
SELECT set_config('icase.rehearsal_context', :'rehearsal_context', true) AS rehearsal_context_set \gset
DO $rbac$
DECLARE context jsonb := current_setting('icase.rehearsal_context')::jsonb;
BEGIN
  IF context->'enabled' IS DISTINCT FROM 'false'::jsonb OR context->>'receiving' IS DISTINCT FROM 'full' THEN
    RAISE EXCEPTION 'Владелец должен видеть точку в режиме просмотра';
  END IF;
END
$rbac$;

SELECT jsonb_build_object('persistedOnCopy',true,'secondConnectionVerified',true,'writeModeEnabled',false);
ROLLBACK;
