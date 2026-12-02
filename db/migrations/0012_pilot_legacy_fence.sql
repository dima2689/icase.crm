-- Fence off the legacy point when its new register is writable. Installing this file
-- does not create a point or activate the pilot. The latch stays in place when the
-- new register is paused, so a pause does not silently reopen the old register.
CREATE TABLE public.icase_legacy_cutover (
  point_id uuid PRIMARY KEY REFERENCES public.points(id),
  locked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.icase_legacy_cutover ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.icase_legacy_cutover FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.icase_fence_legacy_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $guard$
DECLARE
  images jsonb[] := '{}';
  doc jsonb;
  points uuid[] := '{}';
  locations uuid[] := '{}';
  registers uuid[] := '{}';
  accounts uuid[] := '{}';
  sold uuid[] := '{}';
  ref_no text;
  blocked boolean;
BEGIN
  IF to_regclass('icase_next."Store"') IS NULL AND NOT EXISTS(SELECT FROM public.icase_legacy_cutover) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP<>'INSERT' THEN images:=array_append(images,to_jsonb(OLD)); END IF;
  IF TG_OP<>'DELETE' THEN images:=array_append(images,to_jsonb(NEW)); END IF;
  FOREACH doc IN ARRAY images LOOP
    points:=array_append(points,(doc->>'point_id')::uuid);
    locations:=locations || ARRAY[(doc->>'warehouse_id')::uuid,(doc->>'wh_from')::uuid,(doc->>'wh_to')::uuid];
    registers:=array_append(registers,(doc->>'shift_id')::uuid);
    accounts:=accounts || ARRAY[(doc->>'account_id')::uuid,(doc->>'to_account_id')::uuid];
    sold:=array_append(sold,(doc->>'sale_id')::uuid);
    IF TG_TABLE_NAME='cash_ops' THEN
      ref_no:=doc->>'ref';
      IF ref_no IS NOT NULL THEN
        sold:=sold || ARRAY(SELECT id FROM public.sales WHERE num=ref_no);
        points:=points || ARRAY(
          SELECT point_id FROM public.repairs WHERE num=ref_no
          UNION SELECT point_id FROM public.preorders WHERE num=ref_no
          UNION SELECT point_id FROM public.sales WHERE num=ref_no
        );
      END IF;
    END IF;
  END LOOP;

  points:=points || ARRAY(
    SELECT point_id FROM public.warehouses WHERE id=ANY(locations)
    UNION SELECT id FROM public.points WHERE cash_wh=ANY(locations) OR service_wh=ANY(locations)
    UNION SELECT point_id FROM public.shifts WHERE id=ANY(registers)
    UNION SELECT point_id FROM public.fin_accounts WHERE id=ANY(accounts)
    UNION SELECT point_id FROM public.sales WHERE id=ANY(sold)
    UNION SELECT w.point_id FROM public.sales sale JOIN public.warehouses w ON w.id=sale.warehouse_id WHERE sale.id=ANY(sold)
    UNION SELECT p.id FROM public.sales sale JOIN public.points p ON sale.warehouse_id IN (p.cash_wh,p.service_wh)
      WHERE sale.id=ANY(sold)
  );
  -- Take the same row lock as the new register. A cutover UPDATE waits for legacy
  -- transactions already on that point, and new legacy writes wait for the decision.
  blocked:=false;
  IF to_regclass('icase_next."Store"') IS NOT NULL THEN
    EXECUTE $gate$
    SELECT coalesce(bool_or(f.enabled),false)
    FROM (SELECT s."workflowUiEnabled" AND NOT s."isTest" AS enabled
          FROM icase_next."Store" s WHERE s.id=ANY($1) ORDER BY s.id FOR SHARE) f
  $gate$ INTO blocked USING points;
  END IF;
  IF blocked OR EXISTS(SELECT FROM public.icase_legacy_cutover WHERE point_id=ANY(points)) THEN
    RAISE EXCEPTION 'Точка работает в новом учёте. Обновите CRM и выполните операцию в новом разделе.'
      USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION public.icase_fence_legacy_ledger() FROM PUBLIC, anon, authenticated, service_role;

DO $triggers$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['shifts','sales','returns','repairs','preorders','stock','stock_movements','stock_docs','units','cash_ops','fin_ops']
  LOOP
    EXECUTE format('CREATE TRIGGER trg_icase_legacy_ledger BEFORE INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.icase_fence_legacy_ledger()',tab);
  END LOOP;
END $triggers$;
