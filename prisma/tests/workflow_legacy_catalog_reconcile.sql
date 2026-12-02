BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
-- The isolated workflow CI database has no legacy fixture. Use the same column shapes as the old catalogue.
CREATE TABLE public.staff(id uuid PRIMARY KEY,role text,is_active boolean,point_id uuid);
CREATE TABLE public.points(id uuid PRIMARY KEY,is_active boolean,cash_wh uuid,service_wh uuid);
CREATE TABLE public.warehouses(id uuid PRIMARY KEY,name text,point_id uuid,is_active boolean);
CREATE TABLE public.categories(id uuid PRIMARY KEY,name text,parent_id uuid);
CREATE TABLE public.products(id uuid PRIMARY KEY,name text,sku text,barcode text,brand text,price numeric NOT NULL,min_qty integer NOT NULL,
 memory text,color text,is_archived boolean NOT NULL DEFAULT false,ownership text NOT NULL DEFAULT 'own',category_id uuid,warranty_months integer,description text,
 track_serial boolean NOT NULL DEFAULT false,attrs jsonb NOT NULL DEFAULT '{}');
CREATE TABLE public.stock(product_id uuid,warehouse_id uuid,qty integer);
CREATE TABLE public.units(id uuid PRIMARY KEY,product_id uuid,warehouse_id uuid,imei text,imei2 text,serial_no text,status text);

DO $$
DECLARE s uuid; other uuid; boss uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); wh uuid:=gen_random_uuid(); svc uuid:=gen_random_uuid();
 shared uuid:=gen_random_uuid(); unmapped uuid:=gen_random_uuid(); root uuid:=gen_random_uuid(); nested uuid:=gen_random_uuid();
 p_old uuid:=gen_random_uuid(); existing_serial uuid:=gen_random_uuid(); p_new uuid:=gen_random_uuid(); review uuid:=gen_random_uuid();
 commission uuid:=gen_random_uuid(); inactive uuid:=gen_random_uuid(); model uuid:=gen_random_uuid(); qty_before numeric; units_before int;
 r jsonb; fp text; req uuid;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Сверка · точка',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"isTest") VALUES('Сверка · другая точка',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(boss,'Владелец'),(manager,'Управляющий');
 INSERT INTO "StoreRole" VALUES(boss,s,'OWNER'),(manager,s,'MANAGER'),(manager,other,'MANAGER');
 INSERT INTO public.staff VALUES(boss,'owner',true,NULL),(manager,'manager',true,s);
 INSERT INTO public.points VALUES(s,true,wh,svc);
 INSERT INTO public.warehouses VALUES(wh,'Зал',s,true),(svc,'Запчасти',s,true),(shared,'Общий склад Союз',NULL,true),(unmapped,'Не привязан',s,true);
 INSERT INTO public.categories VALUES(root,'Техника',NULL),(nested,'Аксессуары',root);
 INSERT INTO public.products(id,name,sku,barcode,price,min_qty,category_id,description) VALUES
  (p_old,'Кабель прежде','OLD-1','100',100,0,nested,null),
  (p_new,'Новый товар','NEW-1','200',300,2,nested,'Из источника'),
  (review,'Повтор штрихкода','BAR-CONFLICT','100 ',300,0,nested,null),
  (commission,'Комиссионный товар','COMM-1','400',500,0,nested,null),
  (inactive,'Архивный товар','ARCH-1','500',80,0,nested,null);
 UPDATE public.products SET ownership='commission' WHERE id=commission;
 UPDATE public.products SET is_archived=true WHERE id=inactive;
 INSERT INTO public.products(id,name,sku,barcode,price,min_qty,track_serial) VALUES(existing_serial,'Телефон','IMEI-1','300',1200,0,true);
 INSERT INTO public.stock VALUES(p_old,wh,4),(existing_serial,wh,1),(p_new,shared,671),(p_new,unmapped,2);
 INSERT INTO public.units VALUES(gen_random_uuid(),existing_serial,wh,NULL,NULL,'OLD-SERIAL','in_stock');
 INSERT INTO "ProductModel"(id,name,tracking,category) VALUES(p_old,'Кабель теперь','BATCH_FIFO','Техника/Аксессуары'),(existing_serial,'Телефон','SERIALIZED',NULL);
 INSERT INTO "ModelVariant"(id,"modelId",name,sku,barcode,"retailPrice") VALUES
  (p_old,p_old,'Кабель теперь','OLD-1','100',125),(existing_serial,existing_serial,'Телефон','IMEI-1','300',1200);
 PERFORM set_config('request.jwt.claim.sub',boss::text,true);
 PERFORM public.icase_workspace_command(s,'receive',jsonb_build_object('lines',jsonb_build_array(
  jsonb_build_object('variantId',p_old,'qty',3,'unitAmount',25,'rate',1,'currency','RUB'),
  jsonb_build_object('variantId',existing_serial,'qty',1,'unitAmount',300,'rate',1,'currency','RUB','code','NEW-SERIAL','condition','NEW')
 )),gen_random_uuid());
 SELECT sum(remaining) INTO qty_before FROM "BatchStock";
 SELECT count(*) INTO units_before FROM "ProductSerialItem";
 r:=public.icase_legacy_inventory(s,'legacyBalances','{"filter":"different"}');
 IF r->>'mappingValid' IS DISTINCT FROM 'true' OR jsonb_array_length(r->'rows')<>2 OR jsonb_array_length(r->'unmapped')<>2
 OR NOT EXISTS(SELECT FROM jsonb_array_elements(r->'rows') j WHERE j->>'id'=existing_serial::text AND (j->>'source_qty')::numeric=1
  AND (j->>'target_qty')::numeric=1 AND (j->>'source_only_codes')::int=1 AND (j->>'target_only_codes')::int=1)
 OR NOT EXISTS(SELECT FROM jsonb_array_elements(r->'unmapped') j WHERE j->>'shared'='true' AND (j->>'quantity')::numeric=671)
 THEN RAISE EXCEPTION 'Stock report silently ignored serial changes or shared stock: %',r; END IF;
 UPDATE public.points SET service_wh=wh WHERE id=s;
 r:=public.icase_legacy_inventory(s,'legacyBalances');
 IF r->>'mappingValid' IS DISTINCT FROM 'false' OR jsonb_array_length(r->'rows')<>0
 THEN RAISE EXCEPTION 'The same source warehouse was compared twice: %',r; END IF;
 UPDATE public.points SET service_wh=svc WHERE id=s;


 r:=public.icase_legacy_inventory(s,'legacyCatalog');
 IF r->>'total' IS DISTINCT FROM '6' OR r->>'matched' IS DISTINCT FROM '2'
 OR r->>'ready' IS DISTINCT FROM '2' OR r->>'review' IS DISTINCT FROM '2'
 THEN RAISE EXCEPTION 'Catalog preview did not separate safe and disputed rows: %',r; END IF;
 fp:=r->>'fingerprint';
 UPDATE public.products SET price=301 WHERE id=p_new;
 BEGIN
  PERFORM public.icase_legacy_catalog_import(s,jsonb_build_object('fingerprint',fp),gen_random_uuid());
  RAISE EXCEPTION 'Stale preview was applied' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 fp:=public.icase_legacy_inventory(s,'legacyCatalog')->>'fingerprint';
 PERFORM set_config('request.jwt.claim.sub',manager::text,true);
 IF public.icase_legacy_inventory(s,'legacyCatalog')->>'ownerRequired' IS DISTINCT FROM 'true'
 OR jsonb_array_length(public.icase_legacy_inventory(s,'legacyBalances')->'unmapped')<>1
 THEN RAISE EXCEPTION 'Manager scope leaked global import or shared warehouses'; END IF;
 BEGIN
  PERFORM public.icase_legacy_catalog_import(s,jsonb_build_object('fingerprint',fp),gen_random_uuid());
  RAISE EXCEPTION 'Manager edited shared catalog';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',boss::text,true);
 req:=gen_random_uuid();r:=public.icase_legacy_catalog_import(s,jsonb_build_object('fingerprint',fp),req);
 IF r->>'created' IS DISTINCT FROM '2' OR r<>public.icase_legacy_catalog_import(s,jsonb_build_object('fingerprint',fp),req)
 OR (SELECT "retailPrice" FROM "ModelVariant" WHERE id=p_old) IS DISTINCT FROM 125::numeric
 OR NOT EXISTS(SELECT FROM "ModelVariant" WHERE id=p_new AND "retailPrice"=301 AND attributes->>'legacyDescription'='Из источника')
 OR NOT EXISTS(SELECT FROM "ModelVariant" WHERE id=inactive AND NOT active)
 OR EXISTS(SELECT FROM "ModelVariant" WHERE id IN (review,commission))
 OR (SELECT sum(remaining) FROM "BatchStock") IS DISTINCT FROM qty_before OR (SELECT count(*) FROM "ProductSerialItem")<>units_before
 THEN RAISE EXCEPTION 'Catalog import overwrote data, caused duplicates or changed stock: %',r; END IF;
 IF public.icase_legacy_inventory(s,'legacyCatalog')->>'ready' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Repeat preview still shows imported items'; END IF;
END $$;
ROLLBACK;
