-- На одноразовой БД после migrate deploy. Выполнять с psql -v ON_ERROR_STOP=1.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
CREATE FUNCTION pg_temp.api(store uuid,action text,body jsonb,request uuid DEFAULT gen_random_uuid()) RETURNS jsonb
LANGUAGE sql AS $$ SELECT public.icase_workflow($1,$2,$3,$4) $$;
CREATE FUNCTION pg_temp.denied(store uuid,action text,body jsonb,pattern text,request uuid DEFAULT gen_random_uuid()) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN PERFORM pg_temp.api(store,action,body,request);
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE pattern THEN RAISE; END IF; RETURN; END;
 RAISE EXCEPTION 'Ожидался отказ % (%)',action,pattern;
END $$;
CREATE FUNCTION pg_temp.sign_in(actor uuid,assurance text DEFAULT 'aal1') RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claims',jsonb_build_object('sub',$1,'aal',$2)::text,true)::text;
$$;
CREATE FUNCTION pg_temp.variant(label text,track "Tracking",retail numeric) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE m uuid; v uuid; BEGIN
 INSERT INTO "ProductModel"(name,tracking) VALUES(label,track) RETURNING id INTO m;
 INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(m,label,retail) RETURNING id INTO v; RETURN v;
END $$;
CREATE FUNCTION pg_temp.delivery(s uuid,v uuid,q numeric,price numeric,extra jsonb DEFAULT '{}',location text DEFAULT 'SHOWROOM') RETURNS jsonb LANGUAGE sql AS $$
 SELECT pg_temp.api(s,'receive',jsonb_build_object('destination',location,'lines',jsonb_build_array(jsonb_build_object('variantId',v,'qty',q,'unitAmount',price,'rate',1,'currency','RUB')||extra)));
$$;
CREATE FUNCTION pg_temp.tender(w uuid,amount numeric,method text DEFAULT 'CASH') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('method',method,'walletId',w,'amount',amount)
$$;
DO $$
DECLARE s uuid; other uuid; seller uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); master uuid:=gen_random_uuid(); client uuid; cash uuid; bank uuid; safe uuid;
 glass uuid; phone uuid; film uuid; service uuid; part uuid; repair uuid; serial uuid; hold uuid; ol uuid; doc uuid; ticket uuid; orig uuid; n uuid:=gen_random_uuid();
 result jsonb; body jsonb; item jsonb; checks jsonb; trade jsonb; photos jsonb:='{}'; prop text; attachment uuid; contract uuid; before_docs int; before_wallet numeric;
 q numeric; refund jsonb; approved jsonb; due jsonb; int_repair uuid; co uuid; cost numeric; tmp uuid;
BEGIN
 INSERT INTO "Store"(name) VALUES('QA Этап 2') RETURNING id INTO s;
 INSERT INTO "Store"(name) VALUES('QA Другая точка') RETURNING id INTO other;
 INSERT INTO "User"(id,name) VALUES(seller,'Кассир'),(manager,'Управляющий'),(master,'Мастер');
 INSERT INTO "StoreRole" VALUES(seller,s,'SELLER'),(manager,s,'MANAGER'),(master,s,'MASTER');
 INSERT INTO "Customer"(name,phone) VALUES('Тестовый клиент','+79000000338') RETURNING id INTO client;
 INSERT INTO "CashShift"("storeId","openedBy") VALUES(s,seller);
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(s,'Касса','KKT_CASH',20000) RETURNING id INTO cash;
 INSERT INTO "Wallet"("storeId",name,kind,"feeBps") VALUES(s,'Терминал','ACQUIRING',160) RETURNING id INTO bank;
 INSERT INTO "Wallet"("storeId",name,kind) VALUES(s,'Сейф','SAFE_CASH') RETURNING id INTO safe;
 glass:=pg_temp.variant('Стекло','BATCH_FIFO',990); phone:=pg_temp.variant('iPhone','SERIALIZED',12000);
 part:=pg_temp.variant('АКБ','BATCH_FIFO',2900); film:=pg_temp.variant('Лист','CONSUMABLE_SHEET',100); service:=pg_temp.variant('Поклейка','SERVICE',500);
 PERFORM pg_temp.sign_in(manager);
 PERFORM pg_temp.delivery(s,glass,2,100);
 PERFORM pg_temp.delivery(s,glass,3,150);
 result:=pg_temp.api(s,'receive',jsonb_build_object('destination','SERVICE_PARTS','deliveryRub',100,'lines',
 jsonb_build_array(jsonb_build_object('variantId',part,'qty',1,'unitAmount',21,'currency','USD','rate',100),
                   jsonb_build_object('variantId',part,'qty',1,'unitAmount',21,'currency','USDT','rate',100))));
 ASSERT result->>'goodsRub'='4200.00' AND (SELECT sum("lotCostRub")=4300 AND min("lotCostRub")=2150 FROM "BatchStock" WHERE "receiveId"=(result->>'documentId')::uuid);
 INSERT INTO "RepairOrder"(number,"storeId","customerId",device,problem,status,"masterId","finalRub") VALUES('Р-1001',s,client,'iPhone','Замена дисплея','READY_FOR_PICKUP',master,3500) RETURNING id INTO repair;
 INSERT INTO "TradeInTariff" VALUES(s,phone,12000,'{"batteryBelow80":1000}');
 FOREACH prop IN ARRAY ARRAY['front','back','left','right','contract'] LOOP
  INSERT INTO "WorkflowEvidence"("storeId","customerId",kind,"objectKey") VALUES(s,client,prop,'qa/'||prop) RETURNING id INTO attachment;
  IF prop='contract' THEN contract:=attachment; ELSE photos:=photos||jsonb_build_object(prop,attachment); END IF;
 END LOOP;
 checks:='{"mdmClear":true,"carrierClear":true,"blacklistClear":true,"biometrics":"ok","display":"ok","cameras":"ok","microphone":"ok","moisture":"ok","opened":"ok"}';
 trade:=jsonb_build_object('kind','TRADE_IN_BUYOUT','code','490154203237518','variantId',phone,'accountRemoved',true,'unlocked',true,'checks',checks,'batteryHealth',90,'photos',photos,'contractId',contract);
 item:=jsonb_build_object('kind','SALE_ITEM','qty',1,'variantId',glass);
 body:=jsonb_build_object('customerId',client,'lines',jsonb_build_array(jsonb_build_object('kind','REPAIR_PAYOUT','repairId',repair),item,trade),'payments',jsonb_build_array(pg_temp.tender(cash,-7510)));
 PERFORM pg_temp.sign_in(master);
 PERFORM pg_temp.denied(s,'checkout',body,'Нет доступа%');
 PERFORM pg_temp.sign_in(seller);
 PERFORM pg_temp.denied(other,'lookup','{"query":"стекло"}','Нет доступа%');
 PERFORM pg_temp.denied(s,'checkout',jsonb_set(body,'{lines,2,checks,mdmClear}','false'),'Не пройдена проверка%');
 PERFORM pg_temp.denied(s,'checkout',jsonb_set(body,'{lines,2,photos}','{}'),'Отсутствует подтверждённое%');
 PERFORM pg_temp.denied(s,'checkout',jsonb_set(body,'{payments,0,amount}','-7509.99'),'Позиции, сумма%');
 ASSERT (SELECT count(*)=0 FROM "Receipt" WHERE "storeId"=s);
 ASSERT (SELECT status='READY_FOR_PICKUP' FROM "RepairOrder" WHERE id=repair);
 ASSERT (SELECT sum(remaining)=5 FROM "BatchStock" WHERE "variantId"=glass);
 ASSERT NOT EXISTS(SELECT FROM "SerialIdentifier" WHERE value='490154203237518');
 result:=pg_temp.api(s,'checkout',body,n); ticket:=(result->>'receiptId')::uuid;
 ASSERT (result->>'totalRub')::numeric=-7510;
 ASSERT (SELECT count(*)=3 AND sum("netRub")=-7510 FROM "ReceiptItem" WHERE "receiptId"=ticket);
 ASSERT (SELECT "executorId"=master FROM "ReceiptItem" WHERE "receiptId"=ticket AND kind='REPAIR_PAYOUT');
 ASSERT (SELECT status='DELIVERED' FROM "RepairOrder" WHERE id=repair);
 ASSERT (SELECT "costRub"=100 FROM "ReceiptItem" WHERE "receiptId"=ticket AND kind='SALE_ITEM');
 ASSERT (SELECT min(remaining)=1 AND max(remaining)=3 FROM "BatchStock" WHERE "variantId"=glass);
 ASSERT (SELECT count(*)=1 AND sum("amountRub")=-7510 FROM "LedgerEntry" WHERE "walletId"=cash);
 ASSERT (SELECT sum("amountRub")=4490 FROM "FinancialTransaction" WHERE "receiptId"=ticket AND kind='REVENUE');
 ASSERT (SELECT sum("amountRub")=-12000 FROM "FinancialTransaction" WHERE "receiptId"=ticket AND kind='BUYOUT');
 SELECT "serialId" INTO STRICT serial FROM "SerialIdentifier" WHERE value='490154203237518';
 ASSERT (SELECT state='QUARANTINE' AND "purchasePriceRub"=12000 AND "warehouseId"=wf_wh(s,'QUARANTINE_USED') FROM "ProductSerialItem" WHERE id=serial);
 ASSERT pg_temp.api(s,'checkout',body,n)=result;
 PERFORM pg_temp.denied(s,'checkout',body||'{"reason":"изменено"}','Ключ запроса%',n);
 RAISE NOTICE 'OK Смешанный чек -7510, FIFO, двойная проводка, откат, роли, повтор';
 ASSERT pg_temp.api(s,'lookup','{"query":"8 (900) 000-03-38"}')#>>'{result,customerId}'=client::text;
 ASSERT pg_temp.api(s,'lookup','{"query":"490154203237519"}')->>'kind'='invalidImei';
 ASSERT pg_temp.api(s,'lookup','{"query":"490154203237518"}')#>>'{result,state}'='QUARANTINE';
 ASSERT pg_temp.api(s,'lookup','{"query":"P-1001"}')#>>'{result,state}'='DELIVERED';
 ASSERT jsonb_array_length(pg_temp.api(s,'lookup','{"query":"Стек"}')->'result')=1;
 PERFORM pg_temp.sign_in(manager);
 PERFORM pg_temp.api(s,'serial',jsonb_build_object('serialId',serial,'state','REFURBISHING'));
 PERFORM pg_temp.denied(s,'serial',jsonb_build_object('serialId',serial,'state','IN_STOCK_USED'),'Закройте внутренний%');
 PERFORM pg_temp.sign_in(master);
 result:=pg_temp.api(s,'repair_intake',jsonb_build_object('code','490154203237518','internal',true,'device','iPhone','problem','Подготовка'));
 int_repair:=(result->>'repairId')::uuid;
 PERFORM pg_temp.api(s,'repair',jsonb_build_object('repairId',int_repair,'state','DIAGNOSTICS'));
 PERFORM pg_temp.api(s,'repair',jsonb_build_object('repairId',int_repair,'state','IN_PROGRESS'));
 PERFORM pg_temp.api(s,'repair',jsonb_build_object('repairId',int_repair,'partVariantId',part,'qty',1));
 UPDATE "ModelVariant" SET "laborCostRub"=800 WHERE id=service;
 PERFORM pg_temp.api(s,'repair',jsonb_build_object('repairId',int_repair,'laborVariantId',service,'qty',1));
 PERFORM pg_temp.api(s,'repair',jsonb_build_object('repairId',int_repair,'state','READY_FOR_PICKUP'));
 PERFORM pg_temp.api(s,'repair',jsonb_build_object('repairId',int_repair,'state','DELIVERED'));
 PERFORM pg_temp.sign_in(manager);
 result:=pg_temp.api(s,'serial',jsonb_build_object('serialId',serial,'state','IN_STOCK_USED'));
 ASSERT (result->>'capitalizedRub')::numeric=2950;
 ASSERT (SELECT "purchasePriceRub"=14950 AND state='IN_STOCK_USED' FROM "ProductSerialItem" WHERE id=serial);
 INSERT INTO "CustomerOrder"(number,"storeId","customerId",kind,state) VALUES('С-1001',s,client,'WEB','WAITING') RETURNING id INTO hold;
 INSERT INTO "OrderLine"("orderId","variantId","serialId",quantity,"priceRub") VALUES(hold,phone,serial,1,16000) RETURNING id INTO ol;
 PERFORM pg_temp.sign_in(seller);
 result:=pg_temp.api(s,'reserve',jsonb_build_object('orderId',hold,'code','490154203237518'));
 ASSERT (result->>'expiresAt')::timestamptz BETWEEN clock_timestamp()+interval '14 minutes' AND clock_timestamp()+interval '16 minutes';
 PERFORM pg_temp.denied(s,'checkout',jsonb_build_object('lines',jsonb_build_array(item||jsonb_build_object('variantId',phone,'code','490154203237518')),'payments','[]'::jsonb),'Устройство продано%');
 PERFORM pg_temp.api(s,'advance',jsonb_build_object('orderId',hold,'payment',pg_temp.tender(cash,1000)));
 ASSERT (SELECT "expiresAt">clock_timestamp()+interval '119 minutes' FROM "SerialReservation" WHERE "serialId"=serial);
 ASSERT (pg_temp.api(s,'lookup','{"query":"С-1001"}')#>>'{result,dueRub}')::numeric=15000;
 body:=jsonb_build_object('customerId',client,'lines',jsonb_build_array(jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',hold,'scans',jsonb_build_object(ol,'490154203237518'))),'payments',jsonb_build_array(pg_temp.tender(cash,5000),pg_temp.tender(bank,10000,'ACQUIRING')));
 result:=pg_temp.api(s,'checkout',body);
 ASSERT (result->>'totalRub')::numeric=15000 AND (result->>'grossRub')::numeric=16000;
 ASSERT (SELECT sum("amountRub")=9840 FROM "LedgerEntry" WHERE "walletId"=bank);
 ASSERT (SELECT state='SOLD' FROM "ProductSerialItem" WHERE id=serial);
 ASSERT (SELECT count(*)=1 FROM "Advance" WHERE "orderId"=hold AND "usedBy"=(result->>'receiptId')::uuid);
 RAISE NOTICE 'OK Поиск, блокировка резерва, аванс, комиссия банка, себестоимость ремонта';
 SELECT id INTO STRICT orig FROM "ReceiptItem" WHERE "receiptId"=(result->>'receiptId')::uuid;
 INSERT INTO "WorkflowEvidence"("storeId","customerId",kind,"objectKey") VALUES(s,client,'return_statement','qa/return') RETURNING id INTO attachment;
 refund:=jsonb_build_object('customerId',client,'refundReceiptId',result->>'receiptId','statementId',attachment,'reason','Возврат устройства',
 'lines',jsonb_build_array(jsonb_build_object('kind','REFUND','originalLineId',orig,'qty',1,'code','490154203237518')),'payments',jsonb_build_array(pg_temp.tender(cash,-16000)));
 PERFORM pg_temp.denied(s,'checkout',refund,'Требуется действующее согласование%');
 PERFORM pg_temp.sign_in(manager);
 PERFORM pg_temp.denied(s,'approve',jsonb_build_object('purpose','CASH_REFUND','payload',refund),'Для согласования нужен второй фактор%');
 PERFORM pg_temp.sign_in(manager,'aal2');
 approved:=pg_temp.api(s,'approve',jsonb_build_object('purpose','CASH_REFUND','payload',refund));
 PERFORM pg_temp.denied(s,'checkout',refund||approved,'Требуется действующее согласование%');
 PERFORM pg_temp.sign_in(seller);
 result:=pg_temp.api(s,'checkout',refund||approved);
 ASSERT (result->>'totalRub')::numeric=-16000 AND (SELECT state='QUARANTINE' FROM "ProductSerialItem" WHERE id=serial);
 PERFORM pg_temp.denied(s,'checkout',refund||approved,'Требуется действующее согласование%');
 PERFORM pg_temp.sign_in(manager);
 PERFORM pg_temp.delivery(s,film,6,20);
 INSERT INTO "ConsumableRecipe" VALUES(service,film,1);
 PERFORM pg_temp.sign_in(seller);
 result:=pg_temp.api(s,'checkout',jsonb_build_object('lines',jsonb_build_array(item||jsonb_build_object('variantId',service)),'payments',jsonb_build_array(pg_temp.tender(cash,500))));
 ASSERT (SELECT "costRub"=20 FROM "ReceiptItem" WHERE "receiptId"=(result->>'receiptId')::uuid);
 PERFORM pg_temp.api(s,'spoil',jsonb_build_object('variantId',film,'qty',1,'reason','Ошибка резки'));
 ASSERT (SELECT count(*)=1 FROM "WorkflowTask" WHERE key LIKE 'spoil-%' AND "storeId"=s);
 SELECT sum("amountRub") INTO before_wallet FROM "LedgerEntry" WHERE "walletId"=cash;
 result:=pg_temp.api(s,'encash_offer',jsonb_build_object('from',cash,'to',safe,'amount',50));
 ASSERT (SELECT sum("amountRub")=before_wallet FROM "LedgerEntry" WHERE "walletId"=cash);
 PERFORM pg_temp.sign_in(manager,'aal2');
 PERFORM pg_temp.api(s,'encash_confirm',result);
 ASSERT (SELECT sum("amountRub")=50 FROM "LedgerEntry" WHERE "walletId"=safe);
 RAISE NOTICE 'OK Возврат с независимым 2FA, расходник, инкассация';
 -- Один первоначальный чек, два средства расчёта. Баллы и долг погашаются своими способами.
 INSERT INTO "BonusEntry"("customerId",amount,reason) VALUES(client,600,'Начальный баланс');
 body:=jsonb_build_object('customerId',client,'lines',jsonb_build_array(item),'payments',jsonb_build_array(jsonb_build_object('method','BONUS','amount',300),jsonb_build_object('method','CREDIT','amount',690)));
 PERFORM pg_temp.sign_in(seller);
 INSERT INTO "BonusExcludedPhone" VALUES('+79000000338');
 PERFORM pg_temp.denied(s,'checkout',body,'Для этого телефона%');
 DELETE FROM "BonusExcludedPhone" b WHERE b.phone='+79000000338';
 PERFORM pg_temp.denied(s,'checkout',body,'Требуется действующее согласование%');
 PERFORM pg_temp.sign_in(manager,'aal2');
 approved:=pg_temp.api(s,'approve',jsonb_build_object('purpose','BONUS_REVIEW','payload',(body#>'{payments,0}')||jsonb_build_object('customerId',client)));
 PERFORM pg_temp.sign_in(seller);
 body:=jsonb_set(body,'{payments,0}',(body#>'{payments,0}')||approved);
 result:=pg_temp.api(s,'checkout',body);
 SELECT id INTO STRICT orig FROM "ReceiptItem" WHERE "receiptId"=(result->>'receiptId')::uuid;
 refund:=jsonb_build_object('customerId',client,'refundReceiptId',result->>'receiptId','reason','Возврат','lines',jsonb_build_array(jsonb_build_object('kind','REFUND','qty',1,'originalLineId',orig)),
 'payments',jsonb_build_array(jsonb_build_object('method','BONUS','amount',-300),jsonb_build_object('method','CREDIT','amount',-690)));
 PERFORM pg_temp.denied(s,'checkout',jsonb_set(refund,'{payments}',jsonb_build_array(pg_temp.tender(bank,-990,'ACQUIRING'))),'Проверьте возврат способом%');
 PERFORM pg_temp.api(s,'checkout',refund);
 ASSERT (SELECT sum(amount)=600 FROM "BonusEntry" WHERE "customerId"=client);
 ASSERT (SELECT sum("amountRub")=0 FROM "CustomerDebtEntry" WHERE "customerId"=client);
 -- Отгрузка и приём второй точкой. Последующий резерв первой точки блокирует физическую продажу на второй.
 PERFORM pg_temp.sign_in(manager);
 INSERT INTO "StoreRole" VALUES(manager,other,'MANAGER');
 PERFORM pg_temp.delivery(s,phone,1,40000,'{"code":"TRANSFER-SERIAL","condition":"NEW"}');
 SELECT "serialId" INTO STRICT serial FROM "SerialIdentifier" WHERE value='TRANSFER-SERIAL';
 result:=pg_temp.api(s,'transfer_dispatch',jsonb_build_object('code','TRANSFER-SERIAL','targetStoreId',other));
 ASSERT (SELECT state='IN_TRANSIT' AND "warehouseId"=wf_wh(other,'IN_TRANSIT') FROM "ProductSerialItem" WHERE id=serial);
 PERFORM pg_temp.api(other,'transfer_receive',jsonb_build_object('code','TRANSFER-SERIAL'));
 ASSERT (SELECT state='IN_STOCK_NEW' AND "warehouseId"=wf_wh(other,'SHOWROOM') FROM "ProductSerialItem" WHERE id=serial);
 INSERT INTO "CustomerOrder"(number,"storeId","customerId",kind,state) VALUES('ПЗ-8',s,client,'PREORDER','WAITING') RETURNING id INTO hold;
 INSERT INTO "OrderLine"("orderId","variantId","serialId",quantity,"priceRub") VALUES(hold,phone,serial,1,50000);
 PERFORM pg_temp.sign_in(seller);
 PERFORM pg_temp.api(s,'reserve',jsonb_build_object('orderId',hold,'code','TRANSFER-SERIAL'));
 ASSERT (SELECT "storeId"=other FROM "SerialReservation" WHERE "serialId"=serial);
 UPDATE "SerialReservation" SET "expiresAt"=now()-interval '1 second' WHERE "serialId"=serial;
 PERFORM pg_temp.sign_in(manager);
 PERFORM pg_temp.api(other,'maintenance','{}');
 ASSERT (SELECT state='IN_STOCK_NEW' AND "warehouseId"=wf_wh(other,'SHOWROOM') FROM "ProductSerialItem" WHERE id=serial);
 UPDATE "ProductModel" SET brand='Dyson' WHERE id=(SELECT "modelId" FROM "ModelVariant" WHERE id=phone);
 UPDATE "Store" SET "adapterVariantId"=glass WHERE id=s;
 PERFORM pg_temp.delivery(s,phone,1,10000,'{"code":"DYSON-UK","condition":"NEW","plug":"UK"}');
 ASSERT (SELECT "purchasePriceRub"=10100 OR "purchasePriceRub"=10150 FROM "ProductSerialItem" u JOIN "SerialIdentifier" c ON c."serialId"=u.id WHERE c.value='DYSON-UK');
 INSERT INTO "CustomerOrder"(number,"storeId","customerId",kind,state) VALUES('С-019',s,client,'WEB','WAITING') RETURNING id INTO hold;
 INSERT INTO "OrderLine"("orderId","variantId",quantity,"priceRub") VALUES(hold,film,4,100) RETURNING id INTO ol;
 PERFORM pg_temp.api(s,'reserve',jsonb_build_object('orderId',hold,'orderLineId',ol));
 PERFORM pg_temp.denied(s,'checkout',jsonb_build_object('lines',jsonb_build_array(item||jsonb_build_object('variantId',film,'qty',1)),'payments',jsonb_build_array(pg_temp.tender(cash,100))),'Недостаточно свободного%');
 PERFORM pg_temp.api(s,'checkout',jsonb_build_object('customerId',client,'lines',jsonb_build_array(jsonb_build_object('kind','SITE_ORDER_COMPLETE','orderId',hold)),'payments',jsonb_build_array(pg_temp.tender(cash,400))));
 ASSERT NOT EXISTS(SELECT FROM "OrderBatchHold" WHERE "orderLineId"=ol);
 RAISE NOTICE 'OK Бонусы и долг, межточечное перемещение и резерв, TTL, переходник Dyson';
END $$;
ROLLBACK;
