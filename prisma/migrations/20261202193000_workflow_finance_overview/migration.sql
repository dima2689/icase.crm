BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "CashShiftCount" (
 "shiftId" uuid PRIMARY KEY REFERENCES "CashShift",
 expected numeric(16,2) NOT NULL,
 counted numeric(16,2) NOT NULL CHECK(counted>=0),
 note text,
 CHECK(expected=counted OR length(btrim(coalesce(note,'')))>0)
);
REVOKE ALL ON "CashShiftCount" FROM PUBLIC;
CREATE TRIGGER keep_cash_shift_count BEFORE UPDATE OR DELETE OR TRUNCATE ON "CashShiftCount"
 FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
CREATE INDEX finance_receipt_store_period ON "Receipt"("storeId","createdAt");
CREATE INDEX finance_transaction_period ON "FinancialTransaction"("postedAt");

CREATE FUNCTION wf_management_permission(p_store uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
 WHERE sr."storeId"=p_store AND u.id=wf_actor() AND sr.role IN ('OWNER','MANAGER'))
$$;
CREATE FUNCTION wf_management_scope(omit_test boolean) RETURNS SETOF "Store"
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT s.* FROM "Store" s WHERE s.active AND (s."workflowUiEnabled" OR s."isTest")
 AND (NOT omit_test OR (NOT s."isTest" AND s.name !~* '^QA-')) AND wf_management_permission(s.id)
$$;
CREATE FUNCTION wf_cash_book(s uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT round(sum(w."openingBalance"+coalesce((SELECT sum(l.amount) FROM "LedgerEntry" l WHERE l."walletId"=w.id),0)),2)
 FROM "Wallet" w WHERE w."storeId"=s AND w.active AND w.kind='KKT_CASH' AND w.currency='RUB'
$$;
REVOKE ALL ON FUNCTION wf_management_permission(uuid),wf_management_scope(boolean),wf_cash_book(uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_shift_cash_snapshot(p_store uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE sh "CashShift";
BEGIN
 IF NOT wf_customer_desk_access(p_store,true) THEN RAISE EXCEPTION 'Нет доступа к кассе этой точки' USING ERRCODE='42501'; END IF;
 SELECT * INTO sh FROM "CashShift" WHERE "storeId"=p_store AND "closedAt" IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'На точке нет открытой смены'; END IF;
 RETURN jsonb_build_object('id',sh.id,'openedAt',sh."openedAt",'opening',sh."openingCash",'expected',wf_cash_book(p_store));
END $$;

CREATE FUNCTION public.icase_shift_close_counted(p_store uuid,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE sh "CashShift"; prior "WorkflowRequest"; st "Store"; physical numeric; expected_cash numeric;
 actor uuid:=wf_actor(); fingerprint text; explanation text:=nullif(btrim(p->>'reason'),''); result jsonb;
BEGIN
 IF NOT wf_customer_desk_access(p_store,true) THEN RAISE EXCEPTION 'Нет доступа к кассе этой точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Неверный запрос'; END IF;
 fingerprint:=wf_digest(p);
 SELECT * INTO st FROM "Store" WHERE id=p_store AND active FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>'cash_close_counted' OR prior.digest<>fingerprint
  THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 IF st.id IS NULL OR NOT(st."workflowUiEnabled" OR st."isTest") THEN RAISE EXCEPTION 'Точка недоступна для закрытия смены' USING ERRCODE='42501'; END IF;
 IF coalesce(p->>'counted','') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' OR length(explanation)>500
 THEN RAISE EXCEPTION 'Проверьте сумму и комментарий (до 500 символов)'; END IF;
 physical:=(p->>'counted')::numeric;
 SELECT * INTO sh FROM "CashShift" WHERE id=(p->>'id')::uuid AND "storeId"=p_store AND "closedAt" IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Смена уже закрыта или относится к другой точке'; END IF;
 PERFORM 1 FROM "Wallet" WHERE "storeId"=p_store AND kind='KKT_CASH' AND currency='RUB' AND active ORDER BY id FOR UPDATE;
 expected_cash:=wf_cash_book(p_store);
 IF expected_cash IS NULL THEN RAISE EXCEPTION 'У точки нет активного счёта наличных в рублях'; END IF;
 IF expected_cash IS DISTINCT FROM (p->>'expected')::numeric THEN RAISE EXCEPTION 'Сумма по учёту изменилась. Откройте пересчёт заново'; END IF;
 IF expected_cash<>physical AND explanation IS NULL THEN RAISE EXCEPTION 'Для расхождения укажите причину'; END IF;
 INSERT INTO "CashShiftCount"("shiftId",expected,counted,note) VALUES(sh.id,expected_cash,physical,explanation);
 UPDATE "CashShift" SET "closedAt"=clock_timestamp(),"closedBy"=actor WHERE id=sh.id;
 result:=jsonb_build_object('id',sh.id,'expected',expected_cash,'counted',physical,'difference',physical-expected_cash);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,'cash_close_counted',fingerprint,result);
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 PERFORM wf_audit(p_store,'CashShift',sh.id,'CASH_CLOSE_COUNTED',explanation,null,result);
 RETURN result;
END $$;

CREATE FUNCTION public.icase_management(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE anchor "Store"; selected uuid:=nullif(p->>'selected','')::uuid; hide boolean:=coalesce((p->>'excludeQa')::boolean,true);
 first_day date; last_day date; result jsonb;
BEGIN
 SELECT * INTO anchor FROM "Store" WHERE id=p_store AND active AND ( "workflowUiEnabled" OR "isTest");
 IF NOT FOUND OR NOT wf_management_permission(p_store) THEN
  RAISE EXCEPTION 'Отчёты доступны владельцу и управляющему точки' USING ERRCODE='42501';
 END IF;
 IF selected IS NOT NULL AND NOT EXISTS(SELECT FROM wf_management_scope(false) a WHERE a.id=selected) THEN
  RAISE EXCEPTION 'Нет доступа к отчётам выбранной точки' USING ERRCODE='42501';
 END IF;
 IF p_view='managementScope' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'isTest',s."isTest") ORDER BY s.name,s.id),'[]') INTO result
   FROM wf_management_scope(hide)s;
  RETURN result;
 END IF;
 first_day:=coalesce(nullif(p->>'from','')::date,(now() AT TIME ZONE anchor."timeZone")::date);
 last_day:=coalesce(nullif(p->>'to','')::date,first_day);
 IF NOT isfinite(first_day) OR NOT isfinite(last_day) OR last_day<first_day OR last_day-first_day>366
 THEN RAISE EXCEPTION 'Выберите корректный период до одного года'; END IF;

 IF p_view='managementPulse' THEN
  WITH points AS MATERIALIZED (SELECT * FROM wf_management_scope(hide) s WHERE selected IS NULL OR s.id=selected),
  wh AS (SELECT p.id,wf_wh(p.id,'SHOWROOM') id_wh FROM points p),
  balances AS (
   SELECT w.id,w."storeId",w.name,w.kind,w.currency,w."openingBalance"+coalesce(sum(le.amount),0) balance
   FROM "Wallet" w JOIN points p ON p.id=w."storeId" LEFT JOIN "LedgerEntry" le ON le."walletId"=w.id
   WHERE w.active GROUP BY w.id
  ), positions AS (
   SELECT wh.id,b."variantId",sum(b.remaining) qty FROM wh JOIN "BatchStock" b ON b."warehouseId"=wh.id_wh WHERE b.remaining>0 GROUP BY wh.id,b."variantId"
   UNION ALL SELECT wh.id,u."variantId",count(*) FROM wh JOIN "ProductSerialItem" u ON u."warehouseId"=wh.id_wh
     WHERE u.state IN ('IN_STOCK_NEW','IN_STOCK_USED','OPEN_BOX') GROUP BY wh.id,u."variantId"
   UNION ALL SELECT wh.id,h."variantId",-sum(h.quantity) FROM wh JOIN "OrderBatchHold" h ON h."warehouseId"=wh.id_wh
     WHERE h."expiresAt">statement_timestamp() GROUP BY wh.id,h."variantId"
  ), availability AS (SELECT a.id,a."variantId",sum(a.qty) qty FROM positions a GROUP BY a.id,a."variantId"),
  low AS (
   SELECT p.id,count(*) low FROM points p CROSS JOIN "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId"
    LEFT JOIN "PurchaseTarget" t ON t."storeId"=p.id AND t."variantId"=v.id
    LEFT JOIN availability a ON a.id=p.id AND a."variantId"=v.id
   WHERE v.active AND NOT v."awaitingApproval" AND m.tracking<>'SERVICE' AND coalesce(t.minimum,v."minStockThreshold")>greatest(coalesce(a.qty,0),0)
     AND (NOT hide OR (NOT m."isTest" AND v.name !~* '^QA-'))
   GROUP BY p.id
  ), store_rows AS (
   SELECT p.id,p.name,(SELECT sh.id FROM "CashShift" sh WHERE sh."storeId"=p.id AND sh."closedAt" IS NULL) "openShift",
      (SELECT count(*) FROM "RepairOrder" r WHERE r."storeId"=p.id AND r.status='READY_FOR_PICKUP' AND NOT r.internal
       AND r."readyAt"<now()-interval '2 days') "lateRepairs",
      coalesce(low.low,0) "lowStock",
      (SELECT jsonb_build_object('id',sh.id,'closedAt',sh."closedAt",'counted',sc.counted,'expected',sc.expected,
       'difference',sc.counted-sc.expected,'note',sc.note) FROM "CashShift" sh LEFT JOIN "CashShiftCount" sc ON sc."shiftId"=sh.id
       WHERE sh."storeId"=p.id AND sh."closedAt" IS NOT NULL ORDER BY sh."closedAt" DESC,sh.id LIMIT 1) "lastCount",
      (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.kind,x.name,x.id),'[]') FROM balances x WHERE x."storeId"=p.id) wallets
   FROM points p LEFT JOIN low ON low.id=p.id
  ), totals AS (
   SELECT currency,coalesce(sum(balance) FILTER(WHERE kind IN ('KKT_CASH','SAFE_CASH')),0) cash,
    coalesce(sum(balance) FILTER(WHERE kind NOT IN ('KKT_CASH','SAFE_CASH')),0) noncash,
    count(*) FILTER(WHERE balance<0) negative FROM balances GROUP BY currency
  )
  SELECT jsonb_build_object('points',coalesce((SELECT jsonb_agg(x ORDER BY x.name,x.id) FROM store_rows x),'[]'),
    'totals',coalesce((SELECT jsonb_agg(x ORDER BY x.currency) FROM totals x),'[]')) INTO result;
 ELSIF p_view IN ('managementPnl','managementGoods','managementTeam','managementCash') THEN
  WITH points AS MATERIALIZED (
   SELECT s.id,s.name,s."timeZone" zone,first_day::timestamp AT TIME ZONE s."timeZone" lo,
    (last_day+1)::timestamp AT TIME ZONE s."timeZone" hi
   FROM wf_management_scope(hide)s WHERE selected IS NULL OR selected=s.id
  ), sales AS MATERIALIZED (
   SELECT r."storeId" point,r.id receipt,r."customerId" customer,l."executorId" worker,l."variantId" variant,
    coalesce(m.category,'Без категории') category,coalesce(v.name,l.name) name,
    CASE WHEN l.kind='REFUND' THEN l."netRub" ELSE l."netRub"+l."prepaidRub" END revenue,
    CASE WHEN l.kind='REFUND' THEN -l."costRub" ELSE l."costRub" END cost
   FROM points p JOIN "Receipt" r ON r."storeId"=p.id AND r."createdAt">=p.lo AND r."createdAt"<p.hi AND r.state='POSTED'
   JOIN "ReceiptItem" l ON l."receiptId"=r.id LEFT JOIN "ModelVariant" v ON v.id=l."variantId" LEFT JOIN "ProductModel" m ON m.id=v."modelId"
   WHERE l.kind NOT IN ('PREPAYMENT','TRADE_IN_BUYOUT')
     AND (NOT hide OR (NOT coalesce(m."isTest",false) AND coalesce(v.name,l.name) !~* '^QA-'))
  ), wallet_attribution AS (
   SELECT e."transactionId",count(DISTINCT w."storeId") scope_count, bool_or(w."storeId" IS NULL) shared,
    (array_agg(DISTINCT w."storeId") FILTER(WHERE w."storeId" IS NOT NULL))[1] point
   FROM "FinancialTransaction" f JOIN "LedgerEntry" e ON e."transactionId"=f.id JOIN "Wallet" w ON w.id=e."walletId"
   WHERE f.kind='EXPENSE' AND f."receiptId" IS NULL AND f."documentId" IS NULL AND f."postedAt">=(SELECT min(lo) FROM points)
    AND f."postedAt"<(SELECT max(hi) FROM points) GROUP BY e."transactionId"
  ), expenses AS (
   SELECT p.id point,coalesce(nullif(btrim(f.reason),''),'Без основания') reason,-f."amountRub" amount
   FROM "FinancialTransaction" f LEFT JOIN "Receipt" r ON r.id=f."receiptId" LEFT JOIN "StockDocument" doc ON doc.id=f."documentId"
   LEFT JOIN wallet_attribution wa ON wa."transactionId"=f.id
   JOIN points p ON p.id=coalesce(r."storeId",doc."storeId",CASE WHEN wa.scope_count=1 AND NOT wa.shared THEN wa.point END)
   WHERE f.kind='EXPENSE' AND f."postedAt">=p.lo AND f."postedAt"<p.hi
    AND (r.id IS NULL OR r.state='POSTED') AND (doc.id IS NULL OR doc.state='POSTED')
    AND (NOT hide OR r.id IS NULL OR EXISTS(SELECT FROM "ReceiptItem" ri LEFT JOIN "ModelVariant" v ON v.id=ri."variantId" LEFT JOIN "ProductModel" m ON m.id=v."modelId"
     WHERE ri."receiptId"=r.id AND NOT coalesce(m."isTest",false) AND coalesce(v.name,ri.name) !~* '^QA-'))
  ), spent AS (SELECT e.point,sum(e.amount) amount FROM expenses e GROUP BY e.point),
  day_point AS (
   SELECT p.id,p.name,coalesce(s.net_revenue,0) revenue,coalesce(s.returns,0) returns,coalesce(s.cost,0) cost,
    coalesce(e.amount,0) expenses,coalesce(s.net_revenue-s.cost,0) gross,coalesce(s.net_revenue-s.cost,0)-coalesce(e.amount,0) net
   FROM points p LEFT JOIN (SELECT x.point,sum(x.revenue) net_revenue,-sum(x.revenue) FILTER(WHERE x.revenue<0) returns,sum(x.cost) cost FROM sales x GROUP BY x.point)s ON s.point=p.id
   LEFT JOIN spent e ON e.point=p.id
  ), stats AS (
   SELECT coalesce(sum(a.revenue),0) revenue,coalesce(sum(a.returns),0) returns,coalesce(sum(a.cost),0) cost,
    coalesce(sum(a.gross),0) gross,coalesce(sum(a.expenses),0) expenses,coalesce(sum(a.net),0) net FROM day_point a
  ), items AS (SELECT x.variant,x.name,sum(x.revenue) revenue,sum(x.revenue-x.cost) profit FROM sales x WHERE x.variant IS NOT NULL GROUP BY x.variant,x.name),
  ranks AS (
   SELECT i.*,sum(greatest(i.profit,0)) OVER () positive_profit,
    coalesce(sum(greatest(i.profit,0)) OVER(ORDER BY i.profit DESC,i.variant ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) before_profit FROM items i
  ), on_hand AS (
   SELECT w."storeId" point,b."variantId" variant,b."receivedAt" entered,b.remaining quantity,
      round(b."lotCostRub"*b.remaining/b."receivedQty",2) investment
   FROM points p JOIN "SubWarehouse" w ON w."storeId"=p.id AND w.kind<>'IN_TRANSIT' JOIN "BatchStock" b ON b."warehouseId"=w.id AND b.remaining>0
   UNION ALL SELECT w."storeId",u."variantId",u."receivedAt",1,u."purchasePriceRub"
   FROM points p JOIN "SubWarehouse" w ON w."storeId"=p.id JOIN "ProductSerialItem" u ON u."warehouseId"=w.id
   WHERE u.state IN ('IN_STOCK_NEW','OPEN_BOX','IN_STOCK_USED','QUARANTINE','REFURBISHING','RESERVED')
  ), aged_per_point AS (
   SELECT a.point,a.variant,sum(a.quantity) quantity,sum(a.investment) investment FROM on_hand a
   GROUP BY a.point,a.variant HAVING greatest(max(a.entered),coalesce((SELECT max(mv."createdAt") FROM "StockMovement" mv JOIN "SubWarehouse" w ON w.id=mv."warehouseId"
    WHERE w."storeId"=a.point AND mv."variantId"=a.variant),'-infinity'::timestamptz))<now()-interval '60 days'
  ), cash_daily AS (
   SELECT p.name point,(f."postedAt" AT TIME ZONE p.zone)::date AS "day",w.currency,
     sum(greatest(e.amount,0)) inflow,sum(greatest(-e.amount,0)) outflow,sum(e.amount) net
   FROM points p JOIN "Wallet" w ON w."storeId"=p.id JOIN "LedgerEntry" e ON e."walletId"=w.id
   JOIN "FinancialTransaction" f ON f.id=e."transactionId" AND f."postedAt">=p.lo AND f."postedAt"<p.hi
   GROUP BY p.id,p.name,"day",w.currency
  ), closing AS (
   SELECT p.name point,p.zone,sh."closedAt",u.name cashier,c.expected,c.counted,c.counted-c.expected difference,c.note
   FROM points p JOIN "CashShift" sh ON sh."storeId"=p.id AND sh."closedAt">=p.lo AND sh."closedAt"<p.hi
   LEFT JOIN "CashShiftCount" c ON c."shiftId"=sh.id LEFT JOIN "User" u ON u.id=sh."closedBy"
  )
  SELECT jsonb_build_object('pointCount',(SELECT count(*) FROM points))||
    CASE p_view
    WHEN 'managementPnl' THEN (SELECT to_jsonb(z) FROM stats z)||jsonb_build_object(
      'points',coalesce((SELECT jsonb_agg(d ORDER BY d.name,d.id) FROM day_point d),'[]'),
      'reasons',coalesce((SELECT jsonb_agg(a ORDER BY a.amount DESC,a.reason) FROM
        (SELECT reason,sum(amount) amount FROM expenses GROUP BY reason ORDER BY 2 DESC,reason LIMIT 100)a),'[]'))
    WHEN 'managementGoods' THEN jsonb_build_object(
      'goods',coalesce((SELECT jsonb_agg(z ORDER BY z.profit DESC,z.name) FROM (
       SELECT name,revenue,profit,CASE WHEN profit<=0 THEN 'C' WHEN before_profit<.8*positive_profit THEN 'A'
        WHEN before_profit<.95*positive_profit THEN 'B' ELSE 'C' END class FROM ranks ORDER BY profit DESC,variant LIMIT 100)z),'[]'),
      'goodsCount',(SELECT count(*) FROM ranks),
      'categories',coalesce((SELECT jsonb_agg(z ORDER BY z.profit DESC,z.category) FROM
        (SELECT category,sum(revenue) revenue,sum(revenue-cost) profit FROM sales WHERE variant IS NOT NULL GROUP BY category ORDER BY 3 DESC,1 LIMIT 100)z),'[]'),
      'ageing',coalesce((SELECT jsonb_agg(z ORDER BY z.investment DESC,z.name) FROM (
       SELECT v.name,p.name point,a.quantity,a.investment FROM aged_per_point a JOIN points p ON p.id=a.point
        JOIN "ModelVariant" v ON v.id=a.variant JOIN "ProductModel" m ON m.id=v."modelId"
        WHERE NOT hide OR (NOT m."isTest" AND v.name !~* '^QA-') ORDER BY a.investment DESC,p.name,v.name LIMIT 100)z),'[]'))
    WHEN 'managementTeam' THEN jsonb_build_object(
      'receipts',(SELECT count(DISTINCT receipt) FROM sales),'linked',(SELECT count(DISTINCT receipt) FROM sales WHERE customer IS NOT NULL),
      'clients',(SELECT count(DISTINCT customer) FROM sales),
      'repeatCustomers',(SELECT count(*) FROM (SELECT customer FROM sales WHERE customer IS NOT NULL GROUP BY customer HAVING count(DISTINCT receipt)>1)q),
      'team',coalesce((SELECT jsonb_agg(z ORDER BY z.profit DESC,z.name,z.point) FROM (
       SELECT u.name,p.name point,count(DISTINCT l.receipt) receipts,sum(l.revenue) revenue,sum(l.revenue-l.cost) profit
       FROM sales l JOIN "User" u ON u.id=l.worker JOIN points p ON p.id=l.point GROUP BY u.id,p.id,p.name ORDER BY 5 DESC,1,2 LIMIT 100
      )z),'[]'))
    ELSE jsonb_build_object('totals',coalesce((SELECT jsonb_agg(z ORDER BY z.currency) FROM (
       SELECT currency,sum(inflow) inflow,sum(outflow) outflow,sum(net) net FROM cash_daily GROUP BY currency)z),'[]'),
       'days',coalesce((SELECT jsonb_agg(z ORDER BY z."day" DESC,z.point,z.currency) FROM
          (SELECT * FROM cash_daily ORDER BY "day" DESC,point,currency LIMIT 100)z),'[]'),
       'dayCount',(SELECT count(*) FROM cash_daily),'closures',coalesce((SELECT jsonb_agg(z ORDER BY z."closedAt" DESC,z.point) FROM
         (SELECT * FROM closing ORDER BY "closedAt" DESC,point LIMIT 100)z),'[]'),
       'closureCount',(SELECT count(*) FROM closing),
       'varianceCount',(SELECT count(*) FROM closing WHERE difference<>0),
       'missingCount',(SELECT count(*) FROM closing WHERE counted IS NULL))
    END INTO result;
 ELSE RAISE EXCEPTION 'Неизвестный раздел управления';
 END IF;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.icase_management(uuid,text,jsonb),public.icase_shift_cash_snapshot(uuid),public.icase_shift_close_counted(uuid,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_management(uuid,text,jsonb),public.icase_shift_cash_snapshot(uuid),public.icase_shift_close_counted(uuid,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
