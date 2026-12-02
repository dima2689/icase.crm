BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

-- Only drawer tender attached to posted receipts. Other cash movement is outside this figure.
CREATE FUNCTION wf_shift_cash_summary(s uuid, k uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',sh.id,'opening',sh."openingCash",'cashReceipts',x.cash,
  'expected',sh."openingCash"+x.cash)
 FROM "CashShift" sh
 CROSS JOIN LATERAL (
  SELECT coalesce(sum(ps."amountRub"),0) cash FROM "Receipt" r
  JOIN "PaymentSplit" ps ON ps."receiptId"=r.id AND ps.method='CASH'
  WHERE r."storeId"=s AND r."shiftId"=sh.id AND r.state='POSTED'
 ) x
 WHERE sh.id=k AND sh."storeId"=s
$$;
REVOKE ALL ON FUNCTION wf_shift_cash_summary(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_shift_cash(p_store uuid,p_action text,p jsonb,p_request uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); k uuid; summary jsonb; prior jsonb; expected numeric; counted numeric;
 provided numeric; delta numeric; reason text;
BEGIN
 IF NOT EXISTS(SELECT FROM "StoreRole" sr JOIN "User" u ON u.id=sr."userId" AND u.active
  JOIN "Store" s ON s.id=sr."storeId" AND s.active
  WHERE sr."storeId"=p_store AND sr."userId"=actor AND sr.role IN ('OWNER','MANAGER','SELLER'))
 THEN RAISE EXCEPTION 'Нет доступа к смене на этой точке' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Некорректный запрос'; END IF;
 k:=(p->>'id')::uuid;
 IF p_action='preview' THEN
  IF NOT EXISTS(SELECT FROM "CashShift" WHERE id=k AND "storeId"=p_store AND "closedAt" IS NULL)
  THEN RAISE EXCEPTION 'Открытая смена не найдена'; END IF;
  RETURN wf_shift_cash_summary(p_store,k);
 END IF;
 IF p_action IS DISTINCT FROM 'close' THEN RAISE EXCEPTION 'Неизвестная операция'; END IF;
 IF jsonb_typeof(p->'counted') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'expected') IS DISTINCT FROM 'number'
 THEN RAISE EXCEPTION 'Укажите фактическую сумму наличных'; END IF;
 counted:=(p->>'counted')::numeric; provided:=(p->>'expected')::numeric;
 reason:=nullif(btrim(p->>'reason'),'');
 IF counted<0 OR counted>=100000000000000 OR counted<>round(counted,2) OR length(reason)>300
 THEN RAISE EXCEPTION 'Проверьте сумму и причину расхождения'; END IF;
 -- Existing command locks the point and shift, enforces authorization and replays this exact request.
 -- Errors below roll back the close if a concurrent checkout changed the expected amount.
 prior:=public.icase_workspace_command(p_store,'shift_close',p,p_request);
 IF prior?'counted' THEN RETURN prior; END IF;
 summary:=wf_shift_cash_summary(p_store,k); expected:=(summary->>'expected')::numeric;
 IF provided IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Наличные по чекам изменились. Откройте сверку заново.'; END IF;
 delta:=counted-expected;
 IF delta<>0 AND reason IS NULL THEN RAISE EXCEPTION 'Укажите причину расхождения'; END IF;
 summary:=summary||jsonb_build_object('counted',counted,'difference',delta,'reason',reason);
 UPDATE "WorkflowRequest" SET result=summary WHERE id=p_request AND "storeId"=p_store AND "userId"=actor;
 PERFORM wf_audit(p_store,'CashShift',k,'CASH_RECONCILED',reason,NULL,summary);
 RETURN summary;
END $$;
REVOKE ALL ON FUNCTION public.icase_shift_cash(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_shift_cash(uuid,text,jsonb,uuid) TO authenticated;
 END IF;
END $$;
COMMIT;
