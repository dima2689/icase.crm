BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
CREATE FUNCTION pg_temp.reject(s uuid,p jsonb,msg text,req uuid DEFAULT gen_random_uuid()) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN
  PERFORM public.icase_record_retail_return(s,p,req);
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE msg THEN RAISE; END IF;
  RETURN;
 END;
 RAISE EXCEPTION 'Некорректный запрос прошёл. Ожидалось: %',msg;
END $$;

DO $$
DECLARE s uuid; other uuid; seller uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); manager2 uuid:=gen_random_uuid();
 w uuid; wrong_w uuid; b uuid; v uuid; m uuid; u uuid; shift uuid; ticket uuid; li uuid; li2 uuid;
 req uuid:=gen_random_uuid(); result jsonb; body jsonb; batch_line jsonb; serial_line jsonb; quote jsonb;
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Стенд возвратов',true) RETURNING id INTO s;
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Другая точка',true) RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(seller,'Кассир'),(manager,'Управляющий'),(manager2,'Другой управляющий');
 INSERT INTO "StoreRole" VALUES(seller,s,'SELLER'),(manager,s,'MANAGER'),(manager2,other,'MANAGER');
 INSERT INTO "CashShift"("storeId","openedBy") VALUES(s,seller) RETURNING id INTO shift;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Исходный счёт','SBP') RETURNING id INTO w;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Другой счёт','SBP') RETURNING id INTO wrong_w;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Аксессуар','BATCH_FIFO') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,'Аксессуар',10) RETURNING id INTO b;
 INSERT INTO "ProductModel"(name,tracking) VALUES('Телефон','SERIALIZED') RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,'Телефон',130) RETURNING id INTO v;
 PERFORM set_config('request.jwt.claim.sub',manager::text,true);
 PERFORM public.icase_workflow(s,'receive',jsonb_build_object('destination','SHOWROOM','lines',jsonb_build_array(
  jsonb_build_object('variantId',b,'qty',3,'unitAmount',3,'rate',1,'currency','RUB'),
  jsonb_build_object('variantId',v,'qty',1,'unitAmount',70,'rate',1,'currency','RUB','code','RETURN-TEST-SN','condition','NEW'))),gen_random_uuid());
 SELECT "serialId" INTO STRICT u FROM "SerialIdentifier" WHERE value='RETURN-TEST-SN';
 PERFORM set_config('request.jwt.claim.sub',seller::text,true);
 result:=public.icase_workflow(s,'checkout',jsonb_build_object('lines',jsonb_build_array(
  jsonb_build_object('kind','SALE_ITEM','variantId',b,'qty',3,'discountRub',2),
  jsonb_build_object('kind','SALE_ITEM','variantId',v,'qty',1,'code','RETURN-TEST-SN')),
  'payments',jsonb_build_array(jsonb_build_object('method','SBP','walletId',w,'amount',158))),gen_random_uuid());
 ticket:=(result->>'receiptId')::uuid;
 SELECT id INTO STRICT li FROM "ReceiptItem" WHERE "receiptId"=ticket AND "variantId"=b;
 SELECT id INTO STRICT li2 FROM "ReceiptItem" WHERE "receiptId"=ticket AND "variantId"=v;
 batch_line:=jsonb_build_object('id',li,'qty',1);
 serial_line:=jsonb_build_object('id',li2,'qty',1,'code','return-test-sn');
 body:=jsonb_build_object('id',ticket,'reason','Возврат покупателя','reference','Provider-001','confirmed',true,
  'amount',9.33,'lines',jsonb_build_array(batch_line));

 PERFORM pg_temp.reject(s,body,'Нет доступа%',req);
 BEGIN
  PERFORM public.icase_workflow(s,'checkout',jsonb_build_object('refundReceiptId',ticket,'reason','Обход',
   'lines',jsonb_build_array(jsonb_build_object('kind','REFUND','originalLineId',li,'qty',1)),
   'payments',jsonb_build_array(jsonb_build_object('method','SBP','walletId',wrong_w,'amount',-9.33))),gen_random_uuid());
  RAISE EXCEPTION 'Прошёл обход регистрации возврата' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM NOT LIKE 'Оформите безналичный%' THEN RAISE; END IF;
 END;

 PERFORM set_config('request.jwt.claim.sub',manager2::text,true);
 ASSERT public.icase_retail_return(other,'retailReturn',jsonb_build_object('id',ticket)) IS NULL;
 PERFORM pg_temp.reject(other,body,'Откройте кассовую смену');
 PERFORM set_config('request.jwt.claim.sub',manager::text,true);
 ASSERT (public.icase_retail_return(s,'retailReturn',jsonb_build_object('id',ticket))->>'writable')::boolean;
 quote:=public.icase_retail_return(s,'retailReturnEstimate',body);
 ASSERT quote->>'amount'='9.33' AND quote->>'wallet'='Исходный счёт';
 PERFORM pg_temp.reject(s,jsonb_set(body,'{confirmed}','false'),'Укажите причину%');
 PERFORM pg_temp.reject(s,jsonb_set(body,'{amount}', '9.34'),'Сумма не совпадает%');
 PERFORM pg_temp.reject(s,jsonb_set(body,'{lines}',jsonb_build_array(batch_line,batch_line)),'В чеке нет позиции%');
 PERFORM pg_temp.reject(s,jsonb_set(body,'{lines}',jsonb_build_array(batch_line||'{"qty":4}')),'Доступное количество%');
 PERFORM pg_temp.reject(s,jsonb_set(body,'{lines}',jsonb_build_array(serial_line||'{"code":"WRONG"}')),'Сканируйте IMEI%');

 result:=public.icase_record_retail_return(s,body,req);
 ASSERT result->>'totalRub'='-9.33';
 ASSERT public.icase_record_retail_return(s,body,req)=result;
 PERFORM pg_temp.reject(s,body||'{"amount":9.34,"reference":" provider-001 "}', 'Этот номер%');
 ASSERT (SELECT count(*)=1 FROM "Receipt" WHERE "reversesId"=ticket);

 body:=body||jsonb_build_object('amount',139.34,'reference','Provider-002','lines',jsonb_build_array(batch_line,serial_line));
 result:=public.icase_record_retail_return(s,body,gen_random_uuid());
 ASSERT result->>'totalRub'='-139.34';
 ASSERT (SELECT state='QUARANTINE' AND "warehouseId"=wf_wh(s,'QUARANTINE_USED') FROM "ProductSerialItem" WHERE id=u);
 body:=body||jsonb_build_object('amount',9.33,'reference','Provider-003','lines',jsonb_build_array(batch_line));
 result:=public.icase_record_retail_return(s,body,gen_random_uuid());
 ASSERT result->>'totalRub'='-9.33';
 ASSERT (SELECT sum(total)=-158 AND count(*)=3 FROM "Receipt" WHERE "reversesId"=ticket);
 ASSERT (SELECT coalesce(sum("amountRub"),0)=0 FROM "LedgerEntry" WHERE "walletId"=w);
 ASSERT NOT EXISTS(SELECT FROM "LedgerEntry" WHERE "walletId"=wrong_w);
 ASSERT (SELECT sum(remaining)=3 AND sum("lotCostRub")=18 FROM "BatchStock" WHERE "variantId"=b);
 quote:=public.icase_retail_return(s,'retailReturn',jsonb_build_object('id',ticket));
 ASSERT quote->'lines'='[]' AND jsonb_array_length(quote->'returns')=3;
 ASSERT (SELECT count(*)=3 FROM "AuditLog" WHERE action='RETAIL_RETURN' AND "storeId"=s);

 UPDATE "Store" SET "workflowUiEnabled"=false WHERE id=s;
 PERFORM public.icase_record_retail_return(s,body||'{"reference":"Provider-001"}'||jsonb_build_object('amount',9.33),req);
 PERFORM pg_temp.reject(s,body,'Новый учёт на точке не включён');
END $$;
ROLLBACK;
