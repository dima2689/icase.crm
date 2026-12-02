BEGIN;
SET LOCAL search_path=icase_next,pg_catalog;

CREATE TABLE "WooPaymentObservation" (
 "storeId" uuid NOT NULL REFERENCES "Store", "externalId" text NOT NULL,
 digest text NOT NULL, report jsonb NOT NULL, "seenAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("storeId","externalId",digest)
);

CREATE FUNCTION wf_woo_receive(p_store uuid,p_actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE external_id text:=p->>'externalId'; op text:=p->>'operation';
 o "CustomerOrder"; kind text:=p->>'kind'; currency text:=p->>'currency'; total numeric; expected numeric;
 refunds int; paid_utc text:=p->>'paidAtUtc'; reason text; observation jsonb; fingerprint text;
BEGIN
 IF external_id IS NULL OR external_id !~ '^[1-9][0-9]{0,18}$' THEN
   RAISE EXCEPTION 'Invalid WooCommerce order' USING ERRCODE='23514';
 END IF;
 IF NOT EXISTS(SELECT FROM "Store" s JOIN "StoreRole" r ON r."storeId"=s.id AND r."userId"=p_actor
   JOIN "User" u ON u.id=r."userId" AND u.active JOIN "RolePermission" perm ON perm.role=r.role AND perm.permission='reserve'
   WHERE s.id=p_store AND s.active AND s."workflowUiEnabled" AND NOT s."isTest" AND s.name !~* '^QA-')
 THEN RAISE EXCEPTION 'Store or integration account unavailable' USING ERRCODE='42501'; END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('woo-order:'||external_id,0));
 IF op IS DISTINCT FROM 'observe_payment' THEN
   IF op NOT IN ('reserve','cancel') OR op IS NULL THEN RAISE EXCEPTION 'Invalid operation' USING ERRCODE='23514'; END IF;
   IF EXISTS(SELECT FROM "WooPaymentObservation" WHERE "storeId"=p_store AND "externalId"=external_id) THEN
     RETURN jsonb_build_object('state','PAYMENT_REVIEW','reviewRequired',true);
   END IF;
   RETURN wf_woo_intake(p_store,p_actor,p);
 END IF;

 IF kind IS NULL OR kind NOT IN ('payment_reported','refund_reported','cancel_after_payment')
   OR currency IS NULL OR currency !~ '^[A-Z]{3}$'
   OR coalesce(p->>'total','') !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'
   OR coalesce(p->>'refundCount','') !~ '^[0-9]{1,4}$'
   OR (paid_utc IS NOT NULL AND paid_utc !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$')
 THEN RAISE EXCEPTION 'Invalid payment observation' USING ERRCODE='23514'; END IF;
 total:=(p->>'total')::numeric; refunds:=(p->>'refundCount')::int;
 fingerprint:=wf_digest(jsonb_build_object('kind',kind,'currency',currency,'total',round(total,2),'paidAtUtc',paid_utc,'refundCount',refunds));
 SELECT ord.* INTO o FROM "WooOrderLink" w JOIN "CustomerOrder" ord ON ord.id=w."orderId"
 WHERE w."externalId"=external_id AND ord."storeId"=p_store FOR UPDATE OF ord;
 IF o.id IS NOT NULL THEN
   SELECT sum(round(quantity*"priceRub",2)) INTO expected FROM "OrderLine" WHERE "orderId"=o.id;
 END IF;
 reason:=CASE
  WHEN kind='refund_reported' THEN 'refund_reported'
  WHEN kind='cancel_after_payment' THEN 'cancel_after_payment'
  WHEN o.id IS NULL THEN 'order_missing'
  WHEN o.state IN ('COMPLETED','CANCELLED') THEN 'order_closed'
  WHEN currency<>'RUB' THEN 'currency_mismatch'
  WHEN expected IS DISTINCT FROM total THEN 'amount_mismatch'
  ELSE 'matches_order' END;
 observation:=jsonb_build_object('externalId',external_id,'kind',kind,'currency',currency,'siteOrderTotal',round(total,2),
    'expectedRub',expected,'crmOrderNumber',o.number,'reason',reason,'paidAtUtc',paid_utc,'refundCount',refunds);
 INSERT INTO "WooPaymentObservation"("storeId","externalId",digest,report) VALUES(p_store,external_id,fingerprint,observation)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
   RETURN jsonb_build_object('state','PAYMENT_REVIEW','reviewRequired',true,'replayed',true);
 END IF;
 PERFORM wf_task(p_store,'woo-payment-'||kind||'-'||external_id,'Сверить интернет-заказ №'||external_id,observation);
 RETURN jsonb_build_object('state','PAYMENT_REVIEW','reviewRequired',true,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION wf_woo_receive(uuid,uuid,jsonb) FROM PUBLIC;

-- The normal cash path must not collect money again on a website order with payment evidence.
CREATE FUNCTION wf_woo_guard_checkout() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.state IN ('COMPLETED','CANCELLED') AND NEW.state IS DISTINCT FROM OLD.state AND NEW.kind='WEB'
 AND EXISTS(SELECT FROM "WooOrderLink" w JOIN "WooPaymentObservation" p ON p."externalId"=w."externalId" AND p."storeId"=NEW."storeId"
    WHERE w."orderId"=NEW.id)
 THEN RAISE EXCEPTION 'По интернет-заказу есть сообщение об оплате или возврате. Сначала требуется сверка.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wf_woo_guard_checkout() FROM PUBLIC;
CREATE TRIGGER woo_payment_guard BEFORE UPDATE OF state ON "CustomerOrder"
 FOR EACH ROW EXECUTE FUNCTION wf_woo_guard_checkout();

CREATE FUNCTION wf_woo_guard_advance() RETURNS trigger
LANGUAGE plpgsql SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE s uuid;
BEGIN
 SELECT o."storeId" INTO s FROM "CustomerOrder" o WHERE o.id=NEW."orderId" FOR UPDATE;
 IF EXISTS(SELECT FROM "WooOrderLink" w JOIN "WooPaymentObservation" p ON p."externalId"=w."externalId" AND p."storeId"=s
    WHERE w."orderId"=NEW."orderId")
 THEN RAISE EXCEPTION 'По интернет-заказу есть сообщение об оплате или возврате. Сначала требуется сверка.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wf_woo_guard_advance() FROM PUBLIC;
CREATE TRIGGER woo_advance_guard BEFORE INSERT ON "Advance"
 FOR EACH ROW EXECUTE FUNCTION wf_woo_guard_advance();

CREATE OR REPLACE FUNCTION public.workflow_woo_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=icase_next,pg_catalog,pg_temp AS $$
DECLARE c jsonb:=public.workflow_woo_config();
BEGIN
 IF coalesce(length(c->>'icase_workflow_woo_secret'),0)<32 OR c->>'icase_workflow_woo_store' IS NULL OR c->>'icase_workflow_woo_actor' IS NULL
 THEN RAISE EXCEPTION 'Webhook disabled' USING ERRCODE='42501'; END IF;
 RETURN wf_woo_receive((c->>'icase_workflow_woo_store')::uuid,(c->>'icase_workflow_woo_actor')::uuid,p);
END $$;
COMMIT;
