BEGIN;
SET LOCAL search_path=icase_next,public,pg_catalog;
DO $$
DECLARE a uuid; b uuid; c uuid; qa uuid; boss uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); w uuid; other_wallet uuid; foreign_wallet uuid; token uuid;
 tx uuid; fact uuid; foreign_fact uuid; same_dir uuid; p1 uuid; p2 uuid; p3 uuid; match_id uuid; req uuid; r jsonb; body jsonb; args jsonb;
 today date:=(now() AT TIME ZONE 'Europe/Moscow')::date;
BEGIN
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Календарь · Зал',true) RETURNING id INTO a;
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Календарь · Сервис',true) RETURNING id INTO b;
 INSERT INTO "Store"(name,"workflowUiEnabled") VALUES('Календарь · Чужая',true) RETURNING id INTO c;
 INSERT INTO "Store"(name,"isTest") VALUES('QA-Календарь',true) RETURNING id INTO qa;
 INSERT INTO "User"(id,name) VALUES(boss,'Владелец'),(seller,'Кассир');
 INSERT INTO "StoreRole" VALUES(boss,a,'OWNER'),(boss,b,'MANAGER'),(boss,qa,'OWNER'),(seller,a,'SELLER');
 PERFORM set_config('request.jwt.claim.sub',boss::text,true);
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(a,'Расчётный', 'BANK_ACCOUNT',1000) RETURNING id INTO w;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(b,'Другой счёт', 'BANK_ACCOUNT',1000) RETURNING id INTO other_wallet;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(c,'Чужой счёт', 'BANK_ACCOUNT',9999) RETURNING id INTO foreign_wallet;
 INSERT INTO "Wallet"("storeId",name,kind,"openingBalance") VALUES(qa,'Тестовый счёт','BANK_ACCOUNT',9999);
 INSERT INTO "Wallet"("storeId",name,kind,currency,"openingBalance") VALUES(a,'Валютный','CRYPTO_USD','USDT',1.25) RETURNING id INTO token;

 body:=jsonb_build_object('walletId',w,'direction','OUT','title','Аренда','amount',1300,'dueDate',today-1);
 req:=gen_random_uuid();r:=public.icase_calendar_command(a,'create',body,req);p1:=(r->>'id')::uuid;
 IF p1 IS NULL OR r<>public.icase_calendar_command(a,'create',body,req) THEN RAISE EXCEPTION 'Creating plan not idempotent'; END IF;
 PERFORM public.icase_calendar_command(a,'create',body||jsonb_build_object('direction','IN','title','Оплата сегодня','amount',400,'dueDate',today+2),gen_random_uuid());
 p2:=(public.icase_calendar_command(a,'create',body||jsonb_build_object('direction','IN','title','Просроченное поступление','amount',500),gen_random_uuid())->>'id')::uuid;
 p3:=(public.icase_calendar_command(a,'create',body||jsonb_build_object('title','Вторая выплата','amount',100,'dueDate',today+8),gen_random_uuid())->>'id')::uuid;
 PERFORM public.icase_calendar_command(b,'create',body||jsonb_build_object('walletId',other_wallet,'title','Подрядчик','amount',1700,'dueDate',today+2),gen_random_uuid());
 PERFORM public.icase_calendar_command(b,'create',body||jsonb_build_object('walletId',other_wallet,'direction','IN','title','Оплата услуг','amount',1000,'dueDate',today+2),gen_random_uuid());
 PERFORM public.icase_calendar_command(a,'create',body||jsonb_build_object('walletId',token,'title','USDT','amount','0.000001','dueDate',today+1),gen_random_uuid());
 BEGIN
  PERFORM public.icase_calendar_command(a,'create',body||jsonb_build_object('walletId',other_wallet),gen_random_uuid());
  RAISE EXCEPTION 'Wallet from another point accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.icase_calendar(a,'calendarForecast',jsonb_build_object('selected',c));
  RAISE EXCEPTION 'Point scope leaked';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF jsonb_array_length(public.icase_calendar(a,'calendarWallets'))<>3 OR jsonb_array_length(public.icase_calendar(a,'calendarWallets','{"excludeQa":false}'))<>4
 THEN RAISE EXCEPTION 'Calendar accessible scope incorrect'; END IF;
 args:=jsonb_build_object('wallet',w,'span',7);
 r:=public.icase_calendar(a,'calendarForecast',args)->0;
 IF (r->>'balance')::numeric IS DISTINCT FROM 1000::numeric OR (r->>'closing')::numeric IS DISTINCT FROM 100::numeric
 OR (r->>'lateIncoming')::numeric IS DISTINCT FROM 500::numeric OR (r->>'lateOutgoing')::numeric IS DISTINCT FROM 1300::numeric
 OR r->>'firstGap' IS DISTINCT FROM today::text OR (r->'days'->0->>'outflow')::numeric IS DISTINCT FROM 1300::numeric
 THEN RAISE EXCEPTION 'Incorrect overdue logic or mixed wallet forecast: %',r; END IF;
 r:=public.icase_calendar(a,'calendarForecast',jsonb_build_object('wallet',other_wallet,'span',7))->0;
 IF r->>'firstGap' IS NOT NULL OR r->>'firstCautiousGap' IS DISTINCT FROM (today+2)::text OR (r->>'closing')::numeric IS DISTINCT FROM 300::numeric
 THEN RAISE EXCEPTION 'Cautious scenario incorrect: %',r; END IF;

 INSERT INTO "FinancialTransaction"(kind,"userId","amountRub",reason) VALUES('TRANSFER',boss,-500,'Оплата аренды') RETURNING id INTO tx;
 INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(tx,w,-500,1,-500) RETURNING id INTO fact;
 INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(tx,other_wallet,-500,1,-500) RETURNING id INTO foreign_fact;
 INSERT INTO "LedgerEntry"("transactionId","walletId",amount,"exchangeRate","amountRub") VALUES(tx,w,100,1,100) RETURNING id INTO same_dir;
 body:=jsonb_build_object('id',p1,'revision',0,'ledgerId',fact,'amount',500);
 IF public.icase_calendar(a,'calendarFacts',jsonb_build_object('id',p1))->0->>'id' IS DISTINCT FROM fact::text
 THEN RAISE EXCEPTION 'Did not filter available facts by direction and wallet'; END IF;
 BEGIN
  PERFORM public.icase_calendar_command(a,'match',body||jsonb_build_object('ledgerId',foreign_fact),gen_random_uuid());
  RAISE EXCEPTION 'Foreign ledger entry accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_calendar_command(a,'match',body||jsonb_build_object('ledgerId',same_dir,'amount',100),gen_random_uuid());
  RAISE EXCEPTION 'Opposite movement accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 req:=gen_random_uuid();r:=public.icase_calendar_command(a,'match',body,req);match_id:=(r->>'matchId')::uuid;
 IF (r->>'matched')::numeric IS DISTINCT FROM 500::numeric OR match_id IS NULL OR r<>public.icase_calendar_command(a,'match',body,req) THEN
  RAISE EXCEPTION 'Plan/fact not reconciled or replay not idempotent'; END IF;
 BEGIN
  PERFORM public.icase_calendar_command(a,'match',body||jsonb_build_object('id',p3,'amount',1),gen_random_uuid());
  RAISE EXCEPTION 'Same amount of fact allocated twice' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN
  PERFORM public.icase_calendar_command(a,'edit',jsonb_build_object('id',p1,'revision',1,'title','Аренда','amount',499,'dueDate',today),gen_random_uuid());
  RAISE EXCEPTION 'Plan was lowered below matched amount' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 r:=public.icase_calendar(a,'calendarForecast',args)->0;
 IF (r->>'balance')::numeric IS DISTINCT FROM 600::numeric OR (r->>'closing')::numeric IS DISTINCT FROM 200::numeric
 OR (r->>'lateOutgoing')::numeric IS DISTINCT FROM 800::numeric THEN RAISE EXCEPTION 'Matched fact counted twice: %',r; END IF;

 PERFORM public.icase_calendar_command(a,'edit',jsonb_build_object('id',p2,'revision',0,'title','Дата уточнена','amount',500,'dueDate',today+1),gen_random_uuid());
 r:=public.icase_calendar(a,'calendarForecast',args)->0;
 IF (r->>'lateIncoming')::numeric IS DISTINCT FROM 0::numeric OR (r->>'closing')::numeric IS DISTINCT FROM 700::numeric
 THEN RAISE EXCEPTION 'Rescheduled receipt did not return to forecast'; END IF;
 PERFORM public.icase_calendar_command(a,'cancel',jsonb_build_object('id',p1,'revision',1,'reason','Остаток не требуется'),gen_random_uuid());
 PERFORM public.icase_calendar_command(a,'unmatch',jsonb_build_object('id',p1,'revision',2,'matchId',match_id,'reason','Неверное основание'),gen_random_uuid());
 r:=public.icase_calendar(a,'calendarPlan',jsonb_build_object('id',p1));
 IF r->>'cancelReason' IS DISTINCT FROM 'Остаток не требуется' OR r->'matches'->0->>'voidReason' IS DISTINCT FROM 'Неверное основание'
 OR (r->>'matched')::numeric IS DISTINCT FROM 0::numeric OR (SELECT count(*) FROM "LedgerEntry" WHERE "transactionId"=tx)<>3
 THEN RAISE EXCEPTION 'Cancelling or unlinking edited actuals or lost audit'; END IF;
 PERFORM set_config('request.jwt.claim.sub',seller::text,true);
 BEGIN
  PERFORM public.icase_calendar(a,'calendarPlans'); RAISE EXCEPTION 'Cashier accessed management calendar';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
