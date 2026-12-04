BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "PlannedPayment" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "storeId" uuid NOT NULL REFERENCES "Store", "walletId" uuid NOT NULL REFERENCES "Wallet",
 "createdBy" uuid NOT NULL REFERENCES "User", "createdAt" timestamptz NOT NULL DEFAULT now(),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 160), note text,
 direction text NOT NULL CHECK(direction IN ('IN','OUT')), amount numeric(18,6) NOT NULL CHECK(amount>0),
 "dueDate" date NOT NULL CHECK(isfinite("dueDate")), revision integer NOT NULL DEFAULT 0,
 "cancelledAt" timestamptz, "cancelReason" text
);
CREATE INDEX payment_calendar_point_date ON "PlannedPayment"("storeId","dueDate",id);
CREATE INDEX payment_calendar_wallet_date ON "PlannedPayment"("walletId","dueDate");
CREATE TABLE "PlannedPaymentMatch" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "planId" uuid NOT NULL REFERENCES "PlannedPayment",
 "ledgerId" uuid NOT NULL REFERENCES "LedgerEntry", "matchedBy" uuid NOT NULL REFERENCES "User",
 amount numeric(18,6) NOT NULL CHECK(amount>0), "matchedAt" timestamptz NOT NULL DEFAULT now(),
 "voidedAt" timestamptz, "voidedBy" uuid REFERENCES "User", "voidReason" text
);
CREATE INDEX payment_calendar_match_plan ON "PlannedPaymentMatch"("planId");
CREATE INDEX payment_calendar_match_ledger ON "PlannedPaymentMatch"("ledgerId");
REVOKE ALL ON "PlannedPayment","PlannedPaymentMatch" FROM PUBLIC;

CREATE FUNCTION wf_calendar_is_open(s uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT wf_management_permission(s) AND EXISTS(SELECT FROM "Store" p WHERE p.id=s AND p.active AND (p."workflowUiEnabled" OR p."isTest"))
$$;
CREATE FUNCTION wf_calendar_matched(p uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path=icase_next,pg_catalog,pg_temp AS $$
 SELECT coalesce(sum(m.amount),0) FROM "PlannedPaymentMatch" m WHERE m."planId"=p AND m."voidedAt" IS NULL
$$;
REVOKE ALL ON FUNCTION wf_calendar_is_open(uuid),wf_calendar_matched(uuid) FROM PUBLIC;

CREATE FUNCTION public.icase_calendar(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE selected uuid:=nullif(p->>'selected','')::uuid; query_wallet uuid:=nullif(p->>'wallet','')::uuid;
 hide boolean:=coalesce((p->>'excludeQa')::boolean,true); off integer:=least(100000,greatest(0,coalesce((p->>'offset')::integer,0)));
 span integer:=coalesce((p->>'span')::integer,30); wanted text:=coalesce(p->>'status','open'); result jsonb; plan "PlannedPayment";
 zone text;
BEGIN
 IF NOT wf_calendar_is_open(p_store) THEN RAISE EXCEPTION 'Календарь доступен владельцу и управляющему точки' USING ERRCODE='42501'; END IF;
 IF selected IS NOT NULL AND NOT wf_calendar_is_open(selected)
  THEN RAISE EXCEPTION 'Нет доступа к платёжному календарю выбранной точки' USING ERRCODE='42501'; END IF;
 IF span NOT IN (7,14,30,60,90) THEN RAISE EXCEPTION 'Выберите горизонт от 7 до 90 дней'; END IF;
 IF p_view IN ('calendarPlan','calendarFacts') THEN
  SELECT * INTO plan FROM "PlannedPayment" pp WHERE pp.id=(p->>'id')::uuid AND wf_calendar_is_open(pp."storeId");
  IF NOT FOUND THEN RAISE EXCEPTION 'Платёж не найден в доступных точках' USING ERRCODE='42501'; END IF;
  SELECT s."timeZone" INTO zone FROM "Store" s WHERE s.id=plan."storeId";
 END IF;
 IF p_view='calendarWallets' THEN
  SELECT coalesce(jsonb_agg(x ORDER BY x.point,x.name,x.id),'[]') INTO result FROM (
   SELECT w.id,w.name,w.currency,s.name point,s.id "storeId",w.active,(now() AT TIME ZONE s."timeZone")::date today
   FROM wf_management_scope(hide)s JOIN "Wallet" w ON w."storeId"=s.id
   WHERE (selected IS NULL OR s.id=selected) AND (w.active OR EXISTS(SELECT FROM "PlannedPayment" pp WHERE pp."walletId"=w.id AND pp."storeId"=s.id))
  )x;
 ELSIF p_view='calendarForecast' THEN
  WITH wallet AS MATERIALIZED (
   SELECT w.id,w.name,w.currency,s.name point,(now() AT TIME ZONE s."timeZone")::date today,
    w."openingBalance"+coalesce((SELECT sum(l.amount) FROM "LedgerEntry" l WHERE l."walletId"=w.id),0) balance
   FROM wf_management_scope(hide)s JOIN "Wallet" w ON w."storeId"=s.id AND w.active
   WHERE (selected IS NULL OR s.id=selected) AND (query_wallet IS NULL OR w.id=query_wallet)
  ), unpaid AS MATERIALIZED (
   SELECT pp."walletId",pp.direction,pp."dueDate",pp.amount-wf_calendar_matched(pp.id) remaining
    FROM wallet w JOIN "PlannedPayment" pp ON pp."walletId"=w.id AND pp."cancelledAt" IS NULL AND pp."dueDate"<w.today+span
    JOIN "Wallet" original ON original.id=w.id AND original."storeId"=pp."storeId"
  ), buckets AS (
   SELECT u."walletId",greatest(w.today,u."dueDate") due,
    coalesce(sum(u.remaining) FILTER (WHERE u.direction='IN' AND u."dueDate">=w.today),0) inflow,
    coalesce(sum(u.remaining) FILTER (WHERE u.direction='OUT'),0) outflow
   FROM unpaid u JOIN wallet w ON w.id=u."walletId" WHERE u.remaining>0
   GROUP BY u."walletId",greatest(w.today,u."dueDate")
  ), dates AS (
   SELECT w.id,w.today+n due,w.balance,coalesce(b.inflow,0) inflow,coalesce(b.outflow,0) outflow
   FROM wallet w CROSS JOIN generate_series(0,span-1) n LEFT JOIN buckets b ON b."walletId"=w.id AND b.due=w.today+n
  ), running AS (
   SELECT d.id,d.due,d.inflow,d.outflow,
    d.balance+sum(d.inflow-d.outflow) OVER(PARTITION BY d.id ORDER BY d.due) forecast,
    d.balance-sum(d.outflow) OVER(PARTITION BY d.id ORDER BY d.due) cautious
   FROM dates d
  ), overview AS (
   SELECT w.id,w.name,w.currency,w.point,w.today,w.balance,
    coalesce((SELECT sum(u.remaining) FROM unpaid u WHERE u."walletId"=w.id AND u.direction='IN' AND u."dueDate"<w.today),0) "lateIncoming",
    coalesce((SELECT sum(u.remaining) FROM unpaid u WHERE u."walletId"=w.id AND u.direction='OUT' AND u."dueDate"<w.today),0) "lateOutgoing",
    (SELECT min(d.due) FROM running d WHERE d.id=w.id AND d.forecast<0) "firstGap",
    (SELECT min(d.due) FROM running d WHERE d.id=w.id AND d.cautious<0) "firstCautiousGap",
    (SELECT min(d.forecast) FROM running d WHERE d.id=w.id) lowest,
    (SELECT d.forecast FROM running d WHERE d.id=w.id AND d.due=w.today+(span-1)) closing,
    (SELECT jsonb_agg(jsonb_build_object('date',d.due,'inflow',d.inflow,'outflow',d.outflow,'forecast',d.forecast,'cautious',d.cautious) ORDER BY d.due)
     FROM running d WHERE d.id=w.id AND (d.due=w.today OR d.due=w.today+(span-1) OR d.inflow<>0 OR d.outflow<>0)) days
   FROM wallet w
  )
  SELECT coalesce(jsonb_agg(y ORDER BY y."firstGap" NULLS LAST,y."firstCautiousGap" NULLS LAST,y.point,y.name,y.id),'[]') INTO result FROM overview y;
 ELSIF p_view='calendarPlans' THEN
  SELECT coalesce(jsonb_agg(x ORDER BY x."dueDate",x.point,x.title,x.id),'[]') INTO result FROM (
   SELECT pp.id,pp.title,pp.direction,pp."dueDate",pp.amount,pp."cancelledAt",w.name wallet,w.currency,w.active,
    s.name point,paid.amount matched,pp.amount-paid.amount remaining,(now() AT TIME ZONE s."timeZone")::date today
   FROM wf_management_scope(hide)s JOIN "PlannedPayment" pp ON pp."storeId"=s.id
   JOIN "Wallet" w ON w.id=pp."walletId" AND w."storeId"=s.id
   CROSS JOIN LATERAL (SELECT wf_calendar_matched(pp.id) amount)paid
   WHERE (selected IS NULL OR s.id=selected) AND (query_wallet IS NULL OR w.id=query_wallet)
    AND (wanted='all' OR (wanted='open' AND pp."cancelledAt" IS NULL AND pp.amount>paid.amount)
      OR (wanted='paid' AND pp."cancelledAt" IS NULL AND pp.amount=paid.amount) OR (wanted='cancelled' AND pp."cancelledAt" IS NOT NULL))
   ORDER BY pp."dueDate",s.name,pp.title,pp.id LIMIT 51 OFFSET off
  )x;
 ELSIF p_view='calendarPlan' THEN
  SELECT jsonb_build_object('id',plan.id,'storeId',plan."storeId",'walletId',plan."walletId",'wallet',w.name,'currency',w.currency,'active',w.active,
    'title',plan.title,'note',plan.note,'direction',plan.direction,'amount',plan.amount,'dueDate',plan."dueDate",
    'revision',plan.revision,'cancelledAt',plan."cancelledAt",'cancelReason',plan."cancelReason",
    'matched',wf_calendar_matched(plan.id),'remaining',plan.amount-wf_calendar_matched(plan.id),
    'matches',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'amount',m.amount,'actualDate',(f."postedAt" AT TIME ZONE zone)::date,
      'memo',coalesce(r.number,f.reason,f.kind::text),'voidedAt',m."voidedAt",'voidReason',m."voidReason") ORDER BY m."matchedAt" DESC,m.id),'[]')
     FROM "PlannedPaymentMatch" m JOIN "LedgerEntry" l ON l.id=m."ledgerId" JOIN "FinancialTransaction" f ON f.id=l."transactionId"
      LEFT JOIN "Receipt" r ON r.id=f."receiptId" WHERE m."planId"=plan.id))
   INTO result FROM "Wallet" w WHERE w.id=plan."walletId" AND w."storeId"=plan."storeId";
  IF NOT FOUND THEN RAISE EXCEPTION 'Привязка счёта к точке изменилась'; END IF;
 ELSIF p_view='calendarFacts' THEN
  IF plan."cancelledAt" IS NOT NULL THEN RETURN '[]'::jsonb; END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x.at DESC,x.id),'[]') INTO result FROM (
   SELECT l.id,f."postedAt" at,(f."postedAt" AT TIME ZONE zone)::date "localDate",abs(l.amount) amount,
    abs(l.amount)-paid.amount available,coalesce(r.number,nullif(f.reason,''),f.kind::text) memo
   FROM "Wallet" w JOIN "LedgerEntry" l ON l."walletId"=w.id JOIN "FinancialTransaction" f ON f.id=l."transactionId"
   LEFT JOIN "Receipt" r ON r.id=f."receiptId"
   CROSS JOIN LATERAL (SELECT coalesce(sum(m.amount),0) amount FROM "PlannedPaymentMatch" m WHERE m."ledgerId"=l.id AND m."voidedAt" IS NULL)paid
   WHERE w.id=plan."walletId" AND w."storeId"=plan."storeId"
     AND ((plan.direction='IN' AND l.amount>0) OR (plan.direction='OUT' AND l.amount<0)) AND abs(l.amount)>paid.amount
     AND (r.id IS NULL OR r.state='POSTED')
   ORDER BY f."postedAt" DESC,l.id LIMIT 51 OFFSET off
  )x;
 ELSE RAISE EXCEPTION 'Неизвестный раздел платёжного календаря';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_calendar_command(p_store uuid,p_action text,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE plan "PlannedPayment"; w "Wallet"; l "LedgerEntry"; assoc "PlannedPaymentMatch"; prior "WorkflowRequest"; actor uuid:=wf_actor();
 fingerprint text; task text:='calendar_'||p_action; label text; memo text; reason text; d date; n numeric; left_plan numeric; left_fact numeric;
 direction_in text; raw_amount text; result jsonb;
BEGIN
 IF NOT wf_calendar_is_open(p_store) THEN RAISE EXCEPTION 'Нет доступа к календарю точки' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p_action,'') NOT IN ('create','edit','cancel','match','unmatch')
  THEN RAISE EXCEPTION 'Неверная операция календаря'; END IF;
 fingerprint:=wf_digest(p);
 PERFORM 1 FROM "Store" WHERE id=p_store AND active AND ("workflowUiEnabled" OR "isTest") FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Учёт точки приостановлен' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."storeId"<>p_store OR prior."userId"<>actor OR prior.action<>task OR prior.digest<>fingerprint
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 IF p_action<>'create' THEN
  SELECT * INTO plan FROM "PlannedPayment" WHERE id=(p->>'id')::uuid AND "storeId"=p_store FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Платёж не найден на этой точке' USING ERRCODE='42501'; END IF;
  IF plan.revision IS DISTINCT FROM (p->>'revision')::integer THEN RAISE EXCEPTION 'Платёж изменился. Откройте его заново'; END IF;
 END IF;
 SELECT * INTO w FROM "Wallet" WHERE id=CASE WHEN p_action='create' THEN (p->>'walletId')::uuid ELSE plan."walletId" END AND "storeId"=p_store FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Счёт недоступен на этой точке' USING ERRCODE='42501'; END IF;
 IF p_action IN ('create','edit','match') THEN
  raw_amount:=p->>'amount';
  IF coalesce(raw_amount,'') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' THEN RAISE EXCEPTION 'Укажите корректную сумму'; END IF;
  n:=raw_amount::numeric;
  IF n<=0 OR n<>round(n,CASE WHEN w.currency='USDT' THEN 6 ELSE 2 END) THEN RAISE EXCEPTION 'Проверьте сумму и точность валюты'; END IF;
 END IF;
 IF p_action IN ('create','edit') THEN
  label:=nullif(btrim(p->>'title'),'');memo:=nullif(btrim(p->>'note'),'');d:=(p->>'dueDate')::date;
  IF label IS NULL OR length(label)>160 OR length(memo)>500 OR d IS NULL OR NOT isfinite(d) THEN RAISE EXCEPTION 'Укажите название и дату платежа'; END IF;
 END IF;
 IF p_action IN ('cancel','unmatch') THEN
  reason:=nullif(btrim(p->>'reason'),'');
  IF reason IS NULL OR length(reason)>500 THEN RAISE EXCEPTION 'Укажите причину (до 500 символов)'; END IF;
 END IF;
 CASE p_action
 WHEN 'create' THEN
  direction_in:=p->>'direction';
  IF NOT w.active OR coalesce(direction_in,'') NOT IN ('IN','OUT') THEN RAISE EXCEPTION 'Выберите активный счёт и направление'; END IF;
  INSERT INTO "PlannedPayment"("storeId","walletId","createdBy",title,note,direction,amount,"dueDate")
   VALUES(p_store,w.id,actor,label,memo,direction_in,n,d) RETURNING * INTO plan;
 WHEN 'edit' THEN
  IF plan."cancelledAt" IS NOT NULL OR wf_calendar_matched(plan.id)>=plan.amount OR n<wf_calendar_matched(plan.id) THEN
   RAISE EXCEPTION 'Нельзя изменить закрытый план или уменьшить сумму ниже связанного факта'; END IF;
  UPDATE "PlannedPayment" SET title=label,note=memo,"dueDate"=d,amount=n WHERE id=plan.id;
 WHEN 'cancel' THEN
  IF plan."cancelledAt" IS NOT NULL OR wf_calendar_matched(plan.id)>=plan.amount THEN RAISE EXCEPTION 'Платёж уже закрыт'; END IF;
  UPDATE "PlannedPayment" SET "cancelledAt"=clock_timestamp(),"cancelReason"=reason WHERE id=plan.id;
 WHEN 'match' THEN
  IF plan."cancelledAt" IS NOT NULL THEN RAISE EXCEPTION 'Отменённый остаток нельзя связывать с фактом'; END IF;
  SELECT e.* INTO l FROM "LedgerEntry" e JOIN "FinancialTransaction" f ON f.id=e."transactionId" LEFT JOIN "Receipt" r ON r.id=f."receiptId"
   WHERE e.id=(p->>'ledgerId')::uuid AND e."walletId"=w.id AND (r.id IS NULL OR r.state='POSTED')
    AND ((e.amount>0 AND plan.direction='IN') OR (e.amount<0 AND plan.direction='OUT')) FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE EXCEPTION 'Выберите проведённое движение на этом счёте и в том же направлении'; END IF;
  left_plan:=plan.amount-wf_calendar_matched(plan.id);
  SELECT abs(l.amount)-coalesce(sum(m.amount),0) INTO left_fact FROM "PlannedPaymentMatch" m WHERE m."ledgerId"=l.id AND m."voidedAt" IS NULL;
  IF n>least(left_plan,left_fact) THEN RAISE EXCEPTION 'Сумма превышает доступный остаток плана или факта'; END IF;
  INSERT INTO "PlannedPaymentMatch"("planId","ledgerId","matchedBy",amount) VALUES(plan.id,l.id,actor,n) RETURNING * INTO assoc;
 WHEN 'unmatch' THEN
  SELECT * INTO assoc FROM "PlannedPaymentMatch" WHERE id=(p->>'matchId')::uuid AND "planId"=plan.id AND "voidedAt" IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Связь уже снята или не относится к платежу'; END IF;
  PERFORM 1 FROM "LedgerEntry" WHERE id=assoc."ledgerId" FOR UPDATE;
  UPDATE "PlannedPaymentMatch" SET "voidedAt"=clock_timestamp(),"voidedBy"=actor,"voidReason"=reason WHERE id=assoc.id;
 END CASE;
 IF p_action<>'create' THEN UPDATE "PlannedPayment" SET revision=revision+1 WHERE id=plan.id RETURNING * INTO plan; END IF;
 result:=jsonb_build_object('id',plan.id,'revision',plan.revision,'matched',wf_calendar_matched(plan.id),'matchId',assoc.id);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result) VALUES(p_request,p_store,actor,task,fingerprint,result);
 PERFORM wf_audit(p_store,'PlannedPayment',plan.id,upper(task),reason,null,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.icase_calendar(uuid,text,jsonb),public.icase_calendar_command(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.icase_calendar(uuid,text,jsonb),public.icase_calendar_command(uuid,text,jsonb,uuid) TO authenticated;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
