-- Для изолированной тестовой базы после prisma migrate deploy. Данные откатываются.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
SET LOCAL plpgsql.check_asserts=on;
DO $$
DECLARE
  store_id uuid; employee uuid:=gen_random_uuid(); customer uuid; shift_id uuid; ticket uuid;
  model_id uuid; variant_id uuid; unit_id uuid; wh uuid; repair uuid; buy uuid; audit_id bigint;
BEGIN
  INSERT INTO "Store"(name) VALUES('Проверка '||gen_random_uuid()) RETURNING id INTO store_id;
  ASSERT (SELECT count(*)=6 FROM "SubWarehouse" WHERE "storeId"=store_id);
  INSERT INTO "User"(id,name) VALUES(employee,'Продавец');
  INSERT INTO "Customer"(name,phone) VALUES('Покупатель','+79000000011') RETURNING id INTO customer;
  BEGIN
    INSERT INTO "Customer"(name,phone) VALUES('Дубликат','+79000000011');
    RAISE EXCEPTION 'Дубликат телефона';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO "CashShift"("storeId","openedBy") VALUES(store_id,employee) RETURNING id INTO shift_id;
  INSERT INTO "ProductModel"(name,tracking) VALUES('Тестовый телефон','SERIALIZED') RETURNING id INTO model_id;
  INSERT INTO "ModelVariant"("modelId",name,"retailPrice") VALUES(model_id,'Телефон',12000) RETURNING id INTO variant_id;
  SELECT id INTO wh FROM "SubWarehouse" WHERE "storeId"=store_id AND kind='QUARANTINE_USED';
  INSERT INTO "ProductSerialItem"("variantId","warehouseId","sourceCustomerId",state,condition,"purchasePriceRub","sourceAmount","exchangeRate")
    VALUES(variant_id,wh,customer,'QUARANTINE','USED',12000,12000,1) RETURNING id INTO unit_id;
  INSERT INTO "SerialIdentifier"(kind,value,"serialId") VALUES('IMEI','490154203237518',unit_id);
  BEGIN
    INSERT INTO "SerialIdentifier"(kind,value,"serialId") VALUES('IMEI2','490154203237518',unit_id);
    RAISE EXCEPTION 'Дублирующий IMEI2';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO "SerialIdentifier"(kind,value,"serialId") VALUES('IMEI2','490154203237519',unit_id);
    RAISE EXCEPTION 'Неправильная контрольная цифра';
  EXCEPTION WHEN check_violation THEN NULL; END;
  INSERT INTO "TradeInChecklist"("serialId","customerId","inspectedBy","accountRemoved","deviceUnlocked","diagnosticAnswers","baseRub",deductions,"offerRub")
    VALUES(unit_id,customer,employee,true,true,'{}',12000,'[]',12000) RETURNING id INTO buy;
  INSERT INTO "RepairOrder"(number,"storeId","customerId",device,problem,status)
    VALUES('Р-ТЕСТ',store_id,customer,'Телефон','Дисплей','READY_FOR_PICKUP') RETURNING id INTO repair;
  INSERT INTO "Receipt"("storeId","shiftId",number,"cashierId","customerId",kind,total,"requestKey","requestHash")
    VALUES(store_id,shift_id,'Ч-ТЕСТ',employee,customer,'CHECKOUT',-7510,gen_random_uuid(),'fixture') RETURNING id INTO ticket;
  INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","repairId",quantity,"unitPriceRub","netRub")
    VALUES(ticket,1,'REPAIR_PAYOUT','Ремонт',employee,repair,1,3500,3500);
  INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId",quantity,"unitPriceRub","netRub")
    VALUES(ticket,2,'SALE_ITEM','Стекло',employee,1,990,990);
  INSERT INTO "ReceiptItem"("receiptId",position,kind,name,"executorId","tradeInId",quantity,"unitPriceRub","netRub")
    VALUES(ticket,3,'TRADE_IN_BUYOUT','Выкуп',employee,buy,1,12000,-12000);
  INSERT INTO "PaymentSplit"("receiptId",method,"amountRub") VALUES(ticket,'CASH',-7509.99);
  BEGIN
    UPDATE "Receipt" SET state='POSTED' WHERE id=ticket;
    RAISE EXCEPTION 'Принята неверная сумма';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Позиции, сумма%' THEN RAISE; END IF;
  END;
  UPDATE "PaymentSplit" SET "amountRub"=-7510 WHERE "receiptId"=ticket;
  UPDATE "Receipt" SET state='POSTED' WHERE id=ticket;
  BEGIN
    UPDATE "ReceiptItem" SET "netRub"=1 WHERE "receiptId"=ticket;
    RAISE EXCEPTION 'Изменена проведённая строка';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Чек уже проведён' THEN RAISE; END IF; END;
  BEGIN
    DELETE FROM "Receipt" WHERE id=ticket;
    RAISE EXCEPTION 'Удалён чек';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  INSERT INTO "AuditLog"("userId","storeId",entity,"entityId",action) VALUES(employee,store_id,'Receipt',ticket::text,'POSTED') RETURNING id INTO audit_id;
  BEGIN
    UPDATE "AuditLog" SET reason='замена' WHERE id=audit_id;
    RAISE EXCEPTION 'Изменён аудит';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    DELETE FROM "AuditLog" WHERE id=audit_id;
    RAISE EXCEPTION 'Удалён аудит';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    TRUNCATE "AuditLog";
    RAISE EXCEPTION 'Очищен аудит';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
ROLLBACK;
