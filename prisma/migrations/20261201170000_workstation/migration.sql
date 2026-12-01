BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;
ALTER TABLE "Store" ADD COLUMN "workflowUiEnabled" boolean NOT NULL DEFAULT false;

-- The signed user and store membership are checked by the public reader. Keep cost data in the manager-only report.
CREATE FUNCTION wf_ui_finance(s uuid, p jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=icase_next,pg_catalog AS $$
DECLARE first_day date; last_day date; local_zone text; lo timestamptz; hi timestamptz; hide_qa boolean:=coalesce((p->>'excludeQa')::boolean,true); amount_exp numeric; report jsonb;
BEGIN
 SELECT "timeZone" INTO STRICT local_zone FROM "Store" WHERE id=s;
 first_day:=coalesce((p->>'from')::date,(now() AT TIME ZONE local_zone)::date);
 last_day:=coalesce((p->>'to')::date,(now() AT TIME ZONE local_zone)::date);
 IF last_day<first_day OR last_day-first_day>366 THEN RAISE EXCEPTION 'Выберите период до одного года'; END IF;
 lo:=first_day::timestamp AT TIME ZONE local_zone; hi:=(last_day+1)::timestamp AT TIME ZONE local_zone;
 SELECT -coalesce(sum(f."amountRub"),0) INTO amount_exp FROM "FinancialTransaction" f
 LEFT JOIN "Receipt" r ON r.id=f."receiptId" LEFT JOIN "StockDocument" d ON d.id=f."documentId"
 JOIN "Store" st ON st.id=s WHERE f.kind='EXPENSE' AND f."postedAt">=lo AND f."postedAt"<hi
 AND (r."storeId"=s OR d."storeId"=s OR EXISTS(SELECT FROM "LedgerEntry" le JOIN "Wallet" w ON w.id=le."walletId" WHERE le."transactionId"=f.id AND w."storeId"=s))
 AND (NOT hide_qa OR (NOT st."isTest" AND st.name !~* '^QA-' AND (r.id IS NULL OR EXISTS(SELECT FROM "ReceiptItem" ri LEFT JOIN "ModelVariant" v ON v.id=ri."variantId" LEFT JOIN "ProductModel" m ON m.id=v."modelId"
 WHERE ri."receiptId"=r.id AND NOT coalesce(m."isTest",false) AND coalesce(v.name,ri.name) !~* '^QA-'))));
 WITH lines AS MATERIALIZED (
 SELECT r.id receipt,r."customerId" customer,l."executorId" worker,l."variantId" variant,coalesce(m.category,'Без категории') category,coalesce(v.name,l.name) name,
 CASE WHEN l.kind='REFUND' THEN l."netRub" ELSE l."netRub"+l."prepaidRub" END revenue,
 CASE WHEN l.kind='REFUND' THEN -l."costRub" ELSE l."costRub" END cost
 FROM "Receipt" r JOIN "Store" st ON st.id=r."storeId" JOIN "ReceiptItem" l ON l."receiptId"=r.id
 LEFT JOIN "ModelVariant" v ON v.id=l."variantId" LEFT JOIN "ProductModel" m ON m.id=v."modelId"
 WHERE r."storeId"=s AND r.state='POSTED' AND r."createdAt">=lo AND r."createdAt"<hi AND l.kind NOT IN ('PREPAYMENT','TRADE_IN_BUYOUT')
 AND (NOT hide_qa OR (NOT st."isTest" AND st.name !~* '^QA-' AND NOT coalesce(m."isTest",false) AND coalesce(v.name,l.name) !~* '^QA-'))
 ), margins AS (SELECT category,sum(revenue) revenue,sum(revenue-cost) profit FROM lines WHERE variant IS NOT NULL GROUP BY category),
 existing AS (
  SELECT "variantId" variant,w."storeId",b."receivedAt" entered,b.remaining quantity,round(b."lotCostRub"*b.remaining/b."receivedQty",2) investment
  FROM "BatchStock" b JOIN "SubWarehouse" w ON w.id=b."warehouseId" WHERE w."storeId"=s AND b.remaining>0
  UNION ALL SELECT u."variantId",w."storeId",u."receivedAt",1,u."purchasePriceRub" FROM "ProductSerialItem" u JOIN "SubWarehouse" w ON w.id=u."warehouseId"
  WHERE w."storeId"=s AND u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX','QUARANTINE','REFURBISHING')
 ), ageing AS (SELECT v.id,v.name,sum(e.quantity) quantity,sum(e.investment) investment
  FROM existing e JOIN "ModelVariant" v ON v.id=e.variant JOIN "ProductModel" m ON m.id=v."modelId" JOIN "Store" st ON st.id=s
  WHERE NOT hide_qa OR (NOT st."isTest" AND st.name !~* '^QA-' AND NOT m."isTest" AND v.name !~* '^QA-')
  GROUP BY v.id,v.name HAVING greatest(max(e.entered),coalesce((SELECT max(mv."createdAt") FROM "StockMovement" mv JOIN "SubWarehouse" w ON w.id=mv."warehouseId"
   WHERE w."storeId"=s AND mv."variantId"=v.id),'-infinity'::timestamptz))<now()-interval '60 days'),
 goods AS (SELECT variant,name,sum(revenue) revenue,sum(revenue-cost) profit FROM lines WHERE variant IS NOT NULL GROUP BY variant,name),
 ranked AS (SELECT *,sum(greatest(profit,0)) OVER () total_profit,coalesce(sum(greatest(profit,0)) OVER(ORDER BY profit DESC,variant ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) before_profit FROM goods),
 team AS (SELECT u.name,sum(l.revenue) revenue,sum(l.revenue-l.cost) profit,count(DISTINCT l.receipt) receipts FROM lines l JOIN "User" u ON u.id=l.worker GROUP BY u.id,u.name)
 SELECT jsonb_build_object('revenue',coalesce(sum(revenue),0),'returns',coalesce(-sum(revenue) FILTER(WHERE revenue<0),0),'cost',coalesce(sum(cost),0),'expenses',amount_exp,
 'gross',coalesce(sum(revenue-cost),0),'net',coalesce(sum(revenue-cost),0)-amount_exp,'receipts',count(DISTINCT receipt),'linked',count(DISTINCT receipt) FILTER(WHERE customer IS NOT NULL),
 'repeatCustomers',(SELECT count(*) FROM (SELECT customer FROM lines WHERE customer IS NOT NULL GROUP BY customer HAVING count(DISTINCT receipt)>1) x),
 'goods',coalesce((SELECT jsonb_agg(x ORDER BY x.profit DESC,x.name) FROM (SELECT name,revenue,profit,CASE WHEN profit<=0 THEN 'C' WHEN before_profit<.8*total_profit THEN 'A' WHEN before_profit<.95*total_profit THEN 'B' ELSE 'C' END class FROM ranked) x),'[]'),
 'categories',coalesce((SELECT jsonb_agg(margins ORDER BY profit DESC,category) FROM margins),'[]'),
 'ageing',coalesce((SELECT jsonb_agg(ageing ORDER BY investment DESC,name) FROM ageing),'[]'),
 'team',coalesce((SELECT jsonb_agg(team ORDER BY profit DESC,name) FROM team),'[]')) INTO report FROM lines;
 RETURN report;
END $$;

CREATE FUNCTION public.icase_workspace(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE roles "Role"[]; cash boolean; manager boolean; stock boolean; service boolean; result jsonb; key uuid; q text:=left(trim(coalesce(p->>'q','')),160);
 page_start integer:=greatest(0,coalesce((p->>'offset')::integer,0)); o "CustomerOrder";
BEGIN
 SELECT array_agg(sr.role) INTO roles FROM "StoreRole" sr JOIN "Store" st ON st.id=sr."storeId" AND st.active JOIN "User" u ON u.id=sr."userId" AND u.active WHERE st.id=p_store AND sr."userId"=wf_actor();
 IF roles IS NULL THEN RAISE EXCEPTION 'Нет доступа к точке' USING ERRCODE='42501'; END IF;
 manager:=roles && ARRAY['OWNER','MANAGER']::"Role"[]; cash:=manager OR 'SELLER'=ANY(roles); stock:=manager OR 'STOREKEEPER'=ANY(roles); service:=manager OR 'MASTER'=ANY(roles);
 key:=(p->>'id')::uuid;
 IF p_view='context' THEN
  SELECT jsonb_build_object('enabled',s."workflowUiEnabled",'testStore',s."isTest",'roles',roles,'point',s.name,'zone',s."timeZone",'shift',(SELECT id FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL),
   'wallets',CASE WHEN cash THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'name',w.name,'kind',w.kind) ORDER BY w.name),'[]') FROM "Wallet" w WHERE w."storeId"=p_store AND w.active AND w.currency='RUB' AND w.kind IN ('KKT_CASH','ACQUIRING','SBP','BANK_ACCOUNT')) ELSE '[]' END,
   'staff',(SELECT coalesce(jsonb_agg(x ORDER BY x.name),'[]') FROM (SELECT DISTINCT u.id,u.name FROM "User" u JOIN "StoreRole" sr ON sr."userId"=u.id WHERE sr."storeId"=p_store AND u.active)x),
   'suppliers',CASE WHEN stock THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name),'[]') FROM "Supplier" WHERE active) ELSE '[]'::jsonb END,
   'categories',(SELECT coalesce(jsonb_agg(DISTINCT category ORDER BY category),'[]') FROM "ProductModel" WHERE nullif(category,'') IS NOT NULL)) INTO result FROM "Store" s WHERE s.id=p_store;
 ELSIF p_view='catalog' AND (cash OR stock OR service) THEN
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT v.id,v.name,v.barcode,v.sku,v."retailPrice",v.attributes,v.memory,v.color,m.category,m.tracking,
    CASE WHEN m.tracking='SERIALIZED' THEN (SELECT count(*) FROM "ProductSerialItem" u WHERE u."variantId"=v.id AND u."warehouseId"=wf_wh(p_store,'SHOWROOM') AND u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX'))
    WHEN m.tracking='SERVICE' THEN null ELSE (SELECT coalesce(sum(remaining),0) FROM "BatchStock" b WHERE b."variantId"=v.id AND b."warehouseId"=wf_wh(p_store,'SHOWROOM'))-(SELECT coalesce(sum(quantity),0) FROM "OrderBatchHold" h WHERE h."variantId"=v.id AND h."warehouseId"=wf_wh(p_store,'SHOWROOM') AND h."expiresAt">now()) END available
   FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId" WHERE v.active AND (key IS NULL OR v.id=key)
    AND (q='' OR strpos(lower(v.name),lower(q))>0 OR lower(v.sku)=lower(q) OR v.barcode=q)
    AND (coalesce(p->>'category','')='' OR m.category=p->>'category' OR starts_with(m.category,(p->>'category')||'/'))
    AND (NOT coalesce((p->>'used')::boolean,false) OR EXISTS(SELECT FROM "ProductSerialItem" u WHERE u."variantId"=v.id AND u.condition='USED' AND u."warehouseId"=wf_wh(p_store,'SHOWROOM')))
    AND (nullif(p->>'min','') IS NULL OR v."retailPrice">=(p->>'min')::numeric) AND (nullif(p->>'max','') IS NULL OR v."retailPrice"<=(p->>'max')::numeric) AND (coalesce(p->>'tracking','')='' OR m.tracking::text=p->>'tracking')
   ORDER BY v.name,v.id LIMIT 51 OFFSET page_start)x;
 ELSIF p_view='registeredCode' AND stock THEN
  SELECT to_jsonb(EXISTS(SELECT FROM "SerialIdentifier" WHERE value=upper(q))) INTO result;
 ELSIF p_view='countBalance' AND stock THEN
  SELECT jsonb_build_object('quantity',coalesce(sum(remaining),0)) INTO result FROM "BatchStock"
  WHERE "warehouseId"=wf_wh(p_store,'SHOWROOM') AND "variantId"=key;
 ELSIF p_view='units' AND (stock OR cash OR service) THEN
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT u.id,u."variantId",u.state,u.condition,u."batteryHealth",w.kind warehouse,c.value code FROM "ProductSerialItem" u JOIN "SubWarehouse" w ON w.id=u."warehouseId" AND w."storeId"=p_store
  LEFT JOIN LATERAL (SELECT value FROM "SerialIdentifier" ci WHERE ci."serialId"=u.id ORDER BY kind LIMIT 1)c ON true WHERE u."variantId"=key ORDER BY c.value,u.id LIMIT 51 OFFSET page_start)x;
 ELSIF p_view='unit' AND (stock OR cash OR service) THEN
  SELECT jsonb_build_object('id',u.id,'code',(SELECT string_agg(value,' · ' ORDER BY kind) FROM "SerialIdentifier" WHERE "serialId"=u.id),
    'name',v.name,'state',u.state,'battery',u."batteryHealth",'kit',u.completeness,'sim',u."regionSim",'plug',u."plugType",
    'source',CASE WHEN stock THEN coalesce(sup.name,c.name) END,'cost',CASE WHEN manager THEN u."purchasePriceRub" END,
    'history',(SELECT coalesce(jsonb_agg(x ORDER BY x.at DESC),'[]') FROM (SELECT DISTINCT d."postedAt" at,d.kind,d.number FROM "StockMovement" m
      JOIN "StockDocument" d ON d.id=m."documentId" WHERE m."serialId"=u.id AND d."storeId"=p_store AND d.state='POSTED')x))
    INTO STRICT result FROM "ProductSerialItem" u JOIN "SubWarehouse" w ON w.id=u."warehouseId" AND w."storeId"=p_store
    JOIN "ModelVariant" v ON v.id=u."variantId" LEFT JOIN "Supplier" sup ON sup.id=u."supplierId"
    LEFT JOIN "Customer" c ON c.id=u."sourceCustomerId" WHERE u.id=key;
 ELSIF p_view='customer' AND (cash OR service) THEN
  SELECT jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'discountPct',c."discountPct",'bonusRub',(SELECT coalesce(sum(amount),0) FROM "BonusEntry" b WHERE b."customerId"=c.id),
   'devices',(SELECT coalesce(jsonb_agg(DISTINCT code),'[]') FROM (SELECT ro."deviceCode" code FROM "RepairOrder" ro WHERE ro."customerId"=c.id AND ro."storeId"=p_store
    UNION SELECT ci.value FROM "Receipt" rec JOIN "ReceiptItem" li ON li."receiptId"=rec.id JOIN "SerialIdentifier" ci ON ci."serialId"=li."serialId" WHERE rec.state='POSTED' AND rec."customerId"=c.id AND rec."storeId"=p_store)d WHERE code IS NOT NULL),
   'repairs',(SELECT coalesce(jsonb_agg(number),'[]') FROM "RepairOrder" WHERE "customerId"=c.id AND "storeId"=p_store AND NOT internal AND status NOT IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR')),
   'orders',(SELECT coalesce(jsonb_agg(number),'[]') FROM "CustomerOrder" WHERE "customerId"=c.id AND "storeId"=p_store AND state NOT IN ('COMPLETED','CANCELLED'))) INTO result
   FROM "Customer" c WHERE c.id=key OR (key IS NULL AND length(regexp_replace(q,'[^0-9]','','g')) IN (10,11) AND c.phone='+7'||right(regexp_replace(q,'[^0-9]','','g'),10));
 ELSIF p_view='repairs' AND (service OR cash) THEN
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT ro.id,ro.number,ro.device,ro.problem,ro.status,ro."customerId",ro."deviceCode",ro."masterId",c.name customer,
    coalesce(ro."finalRub",ro."approvedRub",ro."estimateRub",0) price,(SELECT jsonb_agg("toState") FROM "RepairTransition" WHERE "fromState"=ro.status AND ("toState"<>'DELIVERED' OR ro.internal)) transitions
   FROM "RepairOrder" ro JOIN "Customer" c ON c.id=ro."customerId" WHERE ro."storeId"=p_store AND (key IS NULL OR ro.id=key)
   AND (coalesce(p->>'state','')='' OR ro.status::text=p->>'state') AND (q='' OR strpos(lower(concat_ws(' ',ro.number,ro.device,ro."deviceCode",c.name)),lower(q))>0)
   ORDER BY (ro.status IN ('DELIVERED','CANCELLED_WITHOUT_REPAIR')),ro.number,ro.id LIMIT 51 OFFSET page_start)x;
 ELSIF p_view='order' AND cash THEN
  SELECT * INTO STRICT o FROM "CustomerOrder" WHERE id=key AND "storeId"=p_store;
  SELECT jsonb_build_object('number',o.number,'lines',coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',v.name,'scan',m.tracking='SERIALIZED') ORDER BY l.id),'[]')) INTO result FROM "OrderLine" l JOIN "ModelVariant" v ON v.id=l."variantId" JOIN "ProductModel" m ON m.id=v."modelId" WHERE l."orderId"=o.id;
 ELSIF p_view='sales' AND cash THEN
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT r.id,r.number,r."createdAt",r.total,r.kind,c.name customer FROM "Receipt" r LEFT JOIN "Customer" c ON c.id=r."customerId" WHERE r.state='POSTED' AND r."storeId"=p_store AND (q='' OR strpos(lower(r.number),lower(q))>0) ORDER BY r."createdAt" DESC,r.id LIMIT 51 OFFSET page_start)x;
 ELSIF p_view='receipt' AND cash THEN
  SELECT jsonb_build_object('id',r.id,'number',r.number,'total',r.total,'createdAt',r."createdAt",'store',st.name,'cashier',u.name,'customer',c.name,
   'lines',(SELECT jsonb_agg(jsonb_build_object('name',l.name,'qty',l.quantity,'amount',l."netRub",'prepaid',l."prepaidRub",'comment',l.comment) ORDER BY position) FROM "ReceiptItem" l WHERE l."receiptId"=r.id),
   'payments',(SELECT coalesce(jsonb_agg(jsonb_build_object('method',t.method,'amount',t."amountRub")),'[]') FROM "PaymentSplit" t WHERE t."receiptId"=r.id)) INTO STRICT result
  FROM "Receipt" r JOIN "Store" st ON st.id=r."storeId" JOIN "User" u ON u.id=r."cashierId" LEFT JOIN "Customer" c ON c.id=r."customerId" WHERE r.id=key AND r."storeId"=p_store AND r.state='POSTED';
 ELSIF p_view='documents' AND stock THEN
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT d.id,d.number,d.kind,d.invoice,d."postedAt" FROM "StockDocument" d WHERE d."storeId"=p_store AND d.state='POSTED' ORDER BY d."postedAt" DESC,d.id LIMIT 51 OFFSET page_start)x;
 ELSIF p_view='batchLabels' AND stock THEN
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT v.name,v.barcode,v.sku,v."retailPrice",c.value code,m.quantity FROM "StockDocument" d JOIN "StockMovement" m ON m."documentId"=d.id JOIN "ModelVariant" v ON v.id=m."variantId"
   LEFT JOIN LATERAL (SELECT value FROM "SerialIdentifier" ci WHERE ci."serialId"=m."serialId" ORDER BY ci.kind LIMIT 1)c ON true WHERE d.id=key AND d.state='POSTED' AND d.kind='RECEIVE' AND d."storeId"=p_store AND m.quantity>0 ORDER BY v.name,m.id)x;
 ELSIF p_view='ready' AND cash THEN
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT number,'repair' kind FROM "RepairOrder" WHERE "storeId"=p_store AND NOT internal AND status='READY_FOR_PICKUP'
  UNION ALL SELECT number,'order' kind FROM "CustomerOrder" WHERE "storeId"=p_store AND state IN ('READY','RESERVED') ORDER BY number LIMIT 50)x;
 ELSIF p_view='tariffs' AND cash THEN
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT t."variantId" id,v.name,t."baseRub",t.deductions FROM "TradeInTariff" t JOIN "ModelVariant" v ON v.id=t."variantId" AND v.active WHERE t."storeId"=p_store ORDER BY v.name)x;
 ELSIF p_view='finance' AND manager THEN result:=wf_ui_finance(p_store,p);
 ELSIF p_view='pulse' AND manager THEN
  SELECT jsonb_build_object('openShift',EXISTS(SELECT FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL),
   'lateRepairs',(SELECT count(*) FROM "RepairOrder" WHERE "storeId"=p_store AND status='READY_FOR_PICKUP' AND "readyAt"<now()-interval '14 days'),
   'wallets',(SELECT coalesce(jsonb_agg(x ORDER BY x.name),'[]') FROM (SELECT w.name,w.currency,w."openingBalance"+coalesce(sum(l.amount),0) balance FROM "Wallet" w LEFT JOIN "LedgerEntry" l ON l."walletId"=w.id WHERE w.active AND w."storeId"=p_store GROUP BY w.id)x))
   INTO result FROM "Store" st WHERE st.id=p_store AND (NOT coalesce((p->>'excludeQa')::boolean,true) OR (NOT st."isTest" AND st.name !~* '^QA-'));
 ELSE RAISE EXCEPTION 'Раздел недоступен для этой роли' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;
-- Count the physical shelf (including holds). FIFO may only release unreserved stock.
CREATE FUNCTION wf_adjust_batch(s uuid,op text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog AS $$
DECLARE wh uuid:=wf_wh(s,'SHOWROOM'); v uuid:=(p->>'variantId')::uuid; quantity numeric:=(p->>'quantity')::numeric;
 physical numeric; change numeric; cost numeric; unit_cost numeric; doc uuid; lot uuid; take_id uuid;
 track "Tracking"; reason text:=nullif(btrim(p->>'reason'),''); actor uuid:=wf_actor();
BEGIN
 SELECT m.tracking INTO STRICT track FROM "ModelVariant" x JOIN "ProductModel" m ON m.id=x."modelId" WHERE x.id=v AND x.active;
 IF track NOT IN ('BATCH_FIFO','CONSUMABLE_SHEET') OR reason IS NULL OR quantity IS NULL OR quantity<0 OR quantity>99999999999
    OR quantity<>round(quantity,CASE WHEN track='BATCH_FIFO' THEN 0 ELSE 3 END) THEN RAISE EXCEPTION 'Проверьте количество и основание'; END IF;
 PERFORM wf_lock_variant(wh,v);
 SELECT coalesce(sum(remaining),0) INTO physical FROM "BatchStock" WHERE "warehouseId"=wh AND "variantId"=v;
 IF physical IS DISTINCT FROM (p->>'expected')::numeric THEN RAISE EXCEPTION 'Остаток изменился. Откройте пересчёт заново'; END IF;
 change:=CASE WHEN op='stocktake' THEN quantity-physical ELSE -quantity END;
 IF op='write_off' AND change=0 THEN RAISE EXCEPTION 'Укажите количество для списания'; END IF;
 INSERT INTO "StockDocument"("storeId",number,kind,"createdBy",reason,"fromId","toId")
 VALUES(s,wf_number(CASE WHEN op='stocktake' THEN 'ИН' ELSE 'СП' END),CASE WHEN op='stocktake' THEN 'STOCKTAKE' ELSE 'WRITE_OFF' END::"StockDocKind",actor,reason,
 CASE WHEN change<0 THEN wh END,CASE WHEN change>=0 THEN wh END) RETURNING id INTO doc;
 IF op='stocktake' THEN
  INSERT INTO "Stocktake"("warehouseId","startedBy","closedBy","closedAt","documentId") VALUES(wh,actor,actor,now(),doc) RETURNING id INTO take_id;
  INSERT INTO "StocktakeLine"("stocktakeId","variantId",expected,counted) VALUES(take_id,v,physical,quantity);
 END IF;
 IF change<0 THEN
  cost:=wf_fifo(doc,wh,v,-change);
  IF cost>0 THEN INSERT INTO "FinancialTransaction"(kind,"documentId","userId","amountRub",reason) VALUES('EXPENSE',doc,actor,-cost,reason); END IF;
 ELSIF change>0 THEN
  unit_cost:=(p->>'unitCost')::numeric;
  IF unit_cost IS NULL OR unit_cost<0 OR unit_cost>9999999999 OR unit_cost<>round(unit_cost,2) THEN RAISE EXCEPTION 'Укажите закупочную цену обнаруженного остатка'; END IF;
  cost:=round(change*unit_cost,2);
  INSERT INTO "BatchStock"("variantId","warehouseId","receiveId","receivedAt","receivedQty",remaining,"sourceAmount",currency,"exchangeRate","unitCostRub","lotCostRub")
  VALUES(v,wh,doc,clock_timestamp(),change,change,cost,'RUB',1,unit_cost,cost) RETURNING id INTO lot;
  INSERT INTO "StockMovement"("documentId","warehouseId","variantId","batchId",quantity,"costRub") VALUES(doc,wh,v,lot,change,cost);
 END IF;
 UPDATE "StockDocument" SET state='POSTED',"postedAt"=now() WHERE id=doc;
 RETURN jsonb_build_object('documentId',doc,'before',physical,'after',physical+change);
END $$;
REVOKE ALL ON FUNCTION wf_adjust_batch(uuid,text,jsonb) FROM PUBLIC;
CREATE FUNCTION public.icase_workspace_command(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); id uuid; required_roles "Role"[]; prior "WorkflowRequest"; result jsonb; code text; method "Tracking"; fingerprint text:=wf_digest(p);
BEGIN
 IF NOT EXISTS(SELECT FROM "Store" st WHERE st.id=p_store AND st.active AND ("workflowUiEnabled" OR "isTest")) THEN RAISE EXCEPTION 'Рабочая точка ещё не переведена на новый учёт'; END IF;
 IF p_action NOT IN ('shift_open','shift_close','customer_create','variant_create','stocktake','write_off') THEN RETURN public.icase_workflow(p_store,p_action,p,p_request); END IF;
 required_roles:=CASE WHEN p_action IN ('variant_create','stocktake','write_off') THEN ARRAY['OWNER','MANAGER','STOREKEEPER']::"Role"[] WHEN p_action='customer_create' THEN ARRAY['OWNER','MANAGER','SELLER','MASTER']::"Role"[] ELSE ARRAY['OWNER','MANAGER','SELLER']::"Role"[] END;
 IF NOT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active WHERE u.id=actor AND sr."storeId"=p_store AND sr.role=ANY(required_roles)) THEN RAISE EXCEPTION 'Нет доступа к операции' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверный запрос'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE "WorkflowRequest".id=p_request;
 IF FOUND THEN
  IF prior."userId"<>actor OR prior."storeId"<>p_store OR prior.action<>p_action OR prior.digest<>fingerprint THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 CASE p_action
 WHEN 'stocktake','write_off' THEN
  result:=wf_adjust_batch(p_store,p_action,p);
 WHEN 'shift_open' THEN
  INSERT INTO "CashShift"("storeId","openedBy","openingCash") VALUES(p_store,actor,coalesce((p->>'openingCash')::numeric,0)) RETURNING "CashShift".id INTO id;
 WHEN 'shift_close' THEN
  UPDATE "CashShift" SET "closedAt"=now(),"closedBy"=actor WHERE "CashShift".id=(p->>'id')::uuid AND "storeId"=p_store AND "closedAt" IS NULL RETURNING "CashShift".id INTO STRICT id;
 WHEN 'customer_create' THEN
  code:=regexp_replace(p->>'phone','[^0-9]','','g');
  IF coalesce(code,'') !~ '^([78][0-9]{10}|[0-9]{10})$' OR nullif(trim(p->>'name'),'') IS NULL THEN RAISE EXCEPTION 'Введите имя и телефон'; END IF;
  INSERT INTO "Customer"(name,phone) VALUES(trim(p->>'name'),'+7'||right(code,10)) ON CONFLICT (phone) DO NOTHING RETURNING "Customer".id INTO id;
  IF id IS NULL THEN SELECT c.id INTO STRICT id FROM "Customer" c WHERE c.phone='+7'||right(code,10); END IF;
 WHEN 'variant_create' THEN
  method:=(p->>'tracking')::"Tracking";
  IF nullif(trim(p->>'name'),'') IS NULL OR (p->>'price')::numeric<0 OR method IS NULL THEN RAISE EXCEPTION 'Укажите название, тип учёта и цену'; END IF;
  INSERT INTO "ProductModel"(name,category,tracking) VALUES(trim(p->>'name'),nullif(trim(p->>'category'),''),method) RETURNING "ProductModel".id INTO id;
  INSERT INTO "ModelVariant"("modelId",name,barcode,"retailPrice") VALUES(id,trim(p->>'name'),nullif(trim(p->>'barcode'),''),(p->>'price')::numeric) RETURNING "ModelVariant".id INTO id;
 END CASE;
 result:=coalesce(result,jsonb_build_object('id',id));
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,p_action,fingerprint,result);
 PERFORM wf_audit(p_store,'WorkflowRequest',p_request,upper(p_action),null,null,result); RETURN result;
END $$;
-- A signed upload is scoped to the employee, point and customer named in the key.
CREATE FUNCTION public.icase_evidence_upload_allowed(object_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT object_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|jpeg|png|pdf)$'
 AND EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
 JOIN "Store" st ON st.id=sr."storeId" AND st.active AND (st."workflowUiEnabled" OR st."isTest")
 JOIN "Customer" c ON c.id::text=split_part(object_name,'/',2)
 WHERE u.id=wf_actor() AND st.id::text=split_part(object_name,'/',1) AND u.id::text=split_part(object_name,'/',3)
 AND sr.role IN ('OWNER','MANAGER','SELLER'));
$$;
REVOKE ALL ON FUNCTION public.icase_evidence_upload_allowed(text) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_evidence_upload_allowed(text) TO authenticated;
  IF to_regclass('storage.buckets') IS NOT NULL AND to_regclass('storage.objects') IS NOT NULL THEN
   INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
   VALUES('icase-workflow-evidence','icase-workflow-evidence',false,15728640,ARRAY['image/jpeg','image/png','application/pdf'])
   ON CONFLICT(id) DO NOTHING;
   IF EXISTS(SELECT FROM storage.buckets WHERE id='icase-workflow-evidence' AND public) THEN RAISE EXCEPTION 'Вложения требуют закрытого хранилища'; END IF;
   CREATE POLICY icase_workflow_upload ON storage.objects FOR INSERT TO authenticated
    WITH CHECK(bucket_id='icase-workflow-evidence' AND owner_id::text=split_part(name,'/',3) AND public.icase_evidence_upload_allowed(name));
  END IF;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.icase_workspace_command(uuid,text,jsonb,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION wf_ui_finance(uuid,jsonb),public.icase_workspace(uuid,text,jsonb) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON FUNCTION public.icase_workspace(uuid,text,jsonb),public.icase_workspace_command(uuid,text,jsonb,uuid) FROM anon; END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN GRANT EXECUTE ON FUNCTION public.icase_workspace(uuid,text,jsonb),public.icase_workspace_command(uuid,text,jsonb,uuid) TO authenticated; END IF;
END $$;
COMMIT;
