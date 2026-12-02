BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

-- Same scope as the single-item price editor. Catalog prices are shared by all points.
CREATE FUNCTION public.icase_repricing(p_store uuid,p_view text,p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE result jsonb; q text:=left(btrim(coalesce(p->>'q','')),160); off integer:=greatest(0,least(100000,coalesce((p->>'offset')::integer,0)));
BEGIN
 IF NOT wf_management_permission(p_store) THEN RAISE EXCEPTION 'Нет доступа к переоценке' USING ERRCODE='42501'; END IF;
 IF p_view='pricingSearch' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.name,z.id),'[]') INTO result
  FROM (SELECT v.id,v.name,v.sku,v.barcode,v."retailPrice" FROM "ModelVariant" v JOIN "ProductModel" m ON m.id=v."modelId"
   JOIN "Store" s ON s.id=p_store AND s.active AND s."isTest"=m."isTest"
   WHERE v.active AND NOT v."awaitingApproval" AND m.tracking<>'SERVICE'
    AND (q='' OR strpos(lower(v.name),lower(q))>0 OR lower(v.sku)=lower(q) OR v.barcode=q)
   ORDER BY v.name,v.id OFFSET off LIMIT 51) z;
 ELSIF p_view='pricingHistory' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z."recordedAt" DESC,z.log_id DESC),'[]') INTO result
  FROM (SELECT a.id log_id,a."entityId" id,a."recordedAt",a.reason,u.name actor,jsonb_array_length(a."afterData"->'lines') count
        FROM "AuditLog" a LEFT JOIN "User" u ON u.id=a."userId"
        WHERE a."storeId"=p_store AND a.entity='CatalogReprice' AND a.action='BATCH_REPRICE'
        ORDER BY a."recordedAt" DESC,a.id DESC OFFSET off LIMIT 51) z;
 ELSIF p_view='pricingDetail' THEN
  SELECT jsonb_build_object('id',a."entityId",'actor',u.name,'reason',a.reason,'recordedAt',a."recordedAt",'lines',a."afterData"->'lines') INTO result
  FROM "AuditLog" a LEFT JOIN "User" u ON u.id=a."userId"
  WHERE a."storeId"=p_store AND a.entity='CatalogReprice' AND a.action='BATCH_REPRICE' AND a."entityId"=(p->>'id')::uuid::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'Переоценка не найдена в этой точке'; END IF;
 ELSIF p_view='pricingLabels' THEN
  -- Always fetch the live name, barcode and price. Historical runs cannot print stale labels.
  SELECT coalesce(jsonb_agg(jsonb_build_object('name',v.name,'sku',v.sku,'barcode',v.barcode,'retailPrice',v."retailPrice")
      ORDER BY v.name,v.id),'[]') INTO result
  FROM "AuditLog" a CROSS JOIN LATERAL jsonb_array_elements(a."afterData"->'lines') x
  JOIN "ModelVariant" v ON v.id=(x->>'id')::uuid AND v.active AND NOT v."awaitingApproval"
  WHERE a."storeId"=p_store AND a.entity='CatalogReprice' AND a.action='BATCH_REPRICE' AND a."entityId"=(p->>'id')::uuid::text;
 ELSE RAISE EXCEPTION 'Неизвестный запрос переоценки';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.icase_batch_reprice(p_store uuid,p jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE actor uuid:=wf_actor(); prior "WorkflowRequest"; fingerprint text:=wf_digest(p);
 reason text:=btrim(p->>'reason'); n integer; rec record; actual "ModelVariant"; model_test boolean; track "Tracking";
 store_test boolean; enabled boolean; lines jsonb:='[]'; result jsonb;
BEGIN
 IF NOT wf_management_permission(p_store) THEN RAISE EXCEPTION 'Нет доступа к переоценке' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Некорректный запрос переоценки'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT * INTO prior FROM "WorkflowRequest" WHERE id=p_request;
 IF FOUND THEN
  IF prior."userId"<>actor OR prior."storeId"<>p_store OR prior.action<>'batch_reprice' OR prior.digest<>fingerprint
   THEN RAISE EXCEPTION 'Ключ занят другой операцией'; END IF;
  RETURN prior.result;
 END IF;
 SELECT s."isTest",s."workflowUiEnabled" INTO store_test,enabled FROM "Store" s WHERE s.id=p_store AND s.active FOR SHARE;
 IF NOT FOUND OR NOT (enabled OR store_test) THEN RAISE EXCEPTION 'Новый учёт на точке не включён'; END IF;
 IF reason IS NULL OR length(reason) NOT BETWEEN 1 AND 500 OR p->'confirmed' IS DISTINCT FROM 'true'::jsonb
  THEN RAISE EXCEPTION 'Укажите основание и подтвердите изменение общего каталога'; END IF;
 IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Выберите товары'; END IF;
 n:=jsonb_array_length(p->'lines');
 IF n NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'От 1 до 100 товаров за одну переоценку'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(p->'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
     OR coalesce(x->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR coalesce(x->>'old','') !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'
     OR coalesce(x->>'price','') !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$') THEN
   RAISE EXCEPTION 'Проверьте товары и розничные цены';
 END IF;
 IF (SELECT count(DISTINCT (x->>'id')::uuid) FROM jsonb_array_elements(p->'lines') x)<>n THEN RAISE EXCEPTION 'Товар повторяется'; END IF;
 -- Lock in stable order and validate every expected price before writing any item.
 FOR rec IN SELECT (x->>'id')::uuid id,(x->>'old')::numeric old,(x->>'price')::numeric price
    FROM jsonb_array_elements(p->'lines') x ORDER BY 1 LOOP
  SELECT v.* INTO actual FROM "ModelVariant" v WHERE v.id=rec.id FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT actual.active OR actual."awaitingApproval" THEN RAISE EXCEPTION 'Один из товаров больше не доступен. Обновите список'; END IF;
  SELECT m."isTest",m.tracking INTO STRICT model_test,track FROM "ProductModel" m WHERE m.id=actual."modelId" FOR SHARE;
  IF track='SERVICE' THEN RAISE EXCEPTION 'Массовая переоценка применяется только к товарам'; END IF;
  IF model_test IS DISTINCT FROM store_test THEN RAISE EXCEPTION 'Тестовые и рабочие товары нельзя переоценивать вместе'; END IF;
  IF rec.old IS DISTINCT FROM actual."retailPrice" THEN RAISE EXCEPTION 'Цена уже изменилась: %. Проверьте список заново',actual.name; END IF;
  IF rec.old=rec.price THEN RAISE EXCEPTION 'Уберите строки без изменения цены'; END IF;
  lines:=lines||jsonb_build_object('id',rec.id,'name',actual.name,'old',rec.old,'price',rec.price);
 END LOOP;
 PERFORM set_config('icase.workflow_request',p_request::text,true);
 FOR rec IN SELECT (x->>'id')::uuid id,x->>'name' name,(x->>'old')::numeric old,(x->>'price')::numeric price FROM jsonb_array_elements(lines) x LOOP
  UPDATE "ModelVariant" SET "retailPrice"=rec.price WHERE id=rec.id;
  PERFORM wf_audit(p_store,'ModelVariant',rec.id,'REPRICE',reason,jsonb_build_object('price',rec.old),jsonb_build_object('price',rec.price));
 END LOOP;
 PERFORM wf_audit(p_store,'CatalogReprice',p_request,'BATCH_REPRICE',reason,NULL,jsonb_build_object('lines',lines));
 result:=jsonb_build_object('id',p_request,'updated',n);
 INSERT INTO "WorkflowRequest"(id,"storeId","userId",action,digest,result)
 VALUES(p_request,p_store,actor,'batch_reprice',fingerprint,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.icase_repricing(uuid,text,jsonb),public.icase_batch_reprice(uuid,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.icase_repricing(uuid,text,jsonb),public.icase_batch_reprice(uuid,jsonb,uuid) TO authenticated;
COMMIT;
