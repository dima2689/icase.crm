BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE s uuid; other uuid; seller uuid:=gen_random_uuid(); master uuid:=gen_random_uuid(); stocker uuid:=gen_random_uuid();
 c uuid; m uuid; v uuid; svc uuid; oid uuid; foreign_order uuid; rep uuid; foreign_rep uuid; req uuid; payload jsonb; r jsonb; panel jsonb; need numeric;
BEGIN
 INSERT INTO "Store"(name,"isTest") VALUES('Клиент · первая точка',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"isTest") VALUES('Клиент · другая точка',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(seller,'Продавец'),(master,'Мастер'),(stocker,'Товаровед');
 INSERT INTO "StoreRole" VALUES(seller,s,'SELLER'),(seller,other,'SELLER'),(master,s,'MASTER'),(stocker,s,'STOREKEEPER');
 PERFORM set_config('request.jwt.claim.sub',seller::text,true);
 c:=(public.icase_workspace_command(s,'customer_create','{"name":"Покупатель","phone":"8 (900) 111-22-33"}',gen_random_uuid())->>'id')::uuid;
 UPDATE "Customer" SET "discountPct"=7 WHERE id=c;
 INSERT INTO "BonusEntry"("customerId",amount,reason) VALUES(c,55,'Тест');
 IF public.icase_customer_desk(s,'clientContext','{"phone":"+7 (900) 111-22-33"}')->>'id' IS DISTINCT FROM c::text
 OR public.icase_customer_desk(s,'clientContext','{"phone":"9001112233"}')->>'id' IS DISTINCT FROM c::text
 OR public.icase_customer_desk(s,'clientContext','{"phone":"89999999999"}') IS NOT NULL
 THEN RAISE EXCEPTION 'Phone lookup did not normalize or distinguish absent clients'; END IF;
 BEGIN
  PERFORM public.icase_customer_desk(s,'clientContext','{"phone":"7900111"}');
  RAISE EXCEPTION 'Invalid phone accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;

 INSERT INTO "ProductModel"(name,tracking) VALUES('Аксессуар','BATCH_FIFO') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,'Кабель',990) RETURNING id INTO v;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Услуга','SERVICE') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,'Услуга',990) RETURNING id INTO svc;
 payload:=jsonb_build_object('customerId',c,'variantId',v,'expectedPrice',990,'quantity',2,
   'dueDate',(now() AT TIME ZONE 'Europe/Moscow')::date+3,'note','Заберёт вечером');
 BEGIN
  PERFORM public.icase_preorder_create(s,payload||'{"expectedPrice":1}',gen_random_uuid());
  RAISE EXCEPTION 'Client-controlled price accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_preorder_create(s,payload||jsonb_build_object('variantId',svc),gen_random_uuid());
  RAISE EXCEPTION 'Service accepted as preorder' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 req:=gen_random_uuid();r:=public.icase_preorder_create(s,payload,req);oid:=(r->>'id')::uuid;
 IF oid IS NULL OR r->>'state' IS DISTINCT FROM 'WAITING' OR r<>public.icase_preorder_create(s,payload,req)
 OR NOT EXISTS(SELECT FROM "OrderLine" WHERE "orderId"=oid AND "variantId"=v AND quantity=2 AND "priceRub"=990)
 OR EXISTS(SELECT FROM "Advance" WHERE "orderId"=oid) OR EXISTS(SELECT FROM "OrderBatchHold" h JOIN "OrderLine" l ON l.id=h."orderLineId" WHERE l."orderId"=oid)
 THEN RAISE EXCEPTION 'Preorder was incorrect or affected money or stock'; END IF;
 IF public.icase_customer_desk(s,'clientPreorders')->0->>'id' IS DISTINCT FROM oid::text
 OR public.icase_customer_desk(s,'clientPreorderDetail',jsonb_build_object('id',oid))->>'note' IS DISTINCT FROM 'Заберёт вечером'
 THEN RAISE EXCEPTION 'Preorder navigation did not find its record'; END IF;
 SELECT needed INTO need FROM wf_purchase_needs(s,'',ARRAY[v]);
 IF need IS DISTINCT FROM 2::numeric THEN RAISE EXCEPTION 'Created order was not seen by procurement'; END IF;
 foreign_order:=(public.icase_preorder_create(other,payload,gen_random_uuid())->>'id')::uuid;
 BEGIN
  PERFORM public.icase_customer_desk(s,'clientPreorderDetail',jsonb_build_object('id',foreign_order));
  RAISE EXCEPTION 'Order exposed at the wrong point';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 PERFORM set_config('request.jwt.claim.sub',master::text,true);
 rep:=(public.icase_workspace_command(s,'repair_intake',jsonb_build_object('device','Телефон клиента','customerId',c,'problem','Диагностика','code','CLIENT-LOCAL'),gen_random_uuid())->>'repairId')::uuid;
 IF rep IS NULL THEN RAISE EXCEPTION 'Existing repair intake did not accept selected client'; END IF;
 INSERT INTO "RepairOrder"(number,"storeId","customerId",device,problem,status,"deviceCode")
 VALUES('Р-ДРУГАЯ-ТОЧКА',other,c,'Аппарат другой точки','Диагностика','ACCEPTED','CLIENT-OTHER') RETURNING id INTO foreign_rep;
 panel:=public.icase_customer_desk(s,'clientContext',jsonb_build_object('id',c));
 IF (panel->>'discountPct')::numeric IS DISTINCT FROM 7::numeric OR (panel->>'bonusRub')::numeric IS DISTINCT FROM 55::numeric
  OR panel->'devices'->0->>'code' IS DISTINCT FROM 'CLIENT-LOCAL'
  OR panel->'repairs'->0->>'id' IS DISTINCT FROM rep::text OR jsonb_array_length(panel->'repairs')<>1
  OR panel->'orders'->0->>'id' IS DISTINCT FROM oid::text OR jsonb_array_length(panel->'orders')<>1
 THEN RAISE EXCEPTION 'Client context is not properly linked or point-scoped: %',panel; END IF;
 BEGIN
  PERFORM public.icase_preorder_create(s,payload,gen_random_uuid());RAISE EXCEPTION 'Master can write preorder';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',seller::text,true);
 req:=gen_random_uuid();payload:=jsonb_build_object('id',oid,'reason','Клиент отменил');
 r:=public.icase_preorder_cancel(s,payload,req);
 IF r->>'state' IS DISTINCT FROM 'CANCELLED' OR r<>public.icase_preorder_cancel(s,payload,req)
 OR public.icase_customer_desk(s,'clientPreorderDetail',jsonb_build_object('id',oid))->>'cancelReason' IS DISTINCT FROM 'Клиент отменил'
 THEN RAISE EXCEPTION 'Cancel or replay did not update the order'; END IF;
 SELECT needed INTO need FROM wf_purchase_needs(s,'',ARRAY[v]);
 IF need IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'Cancelled order still appears in purchase demand'; END IF;
 PERFORM set_config('request.jwt.claim.sub',stocker::text,true);
 BEGIN
  PERFORM public.icase_customer_desk(s,'clientContext',jsonb_build_object('id',c));RAISE EXCEPTION 'Stock-only account can access customer';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
