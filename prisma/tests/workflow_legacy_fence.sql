BEGIN;
SET LOCAL plpgsql.check_asserts=on;
CREATE TABLE public.points(id uuid PRIMARY KEY,cash_wh uuid,service_wh uuid);
CREATE TABLE public.warehouses(id uuid PRIMARY KEY,point_id uuid);
CREATE TABLE public.shifts(id uuid PRIMARY KEY,point_id uuid,status text);
CREATE TABLE public.fin_accounts(id uuid PRIMARY KEY,point_id uuid);
CREATE TABLE public.sales(id uuid PRIMARY KEY,point_id uuid,warehouse_id uuid,shift_id uuid,num text);
CREATE TABLE public.returns(id uuid PRIMARY KEY,sale_id uuid,warehouse_id uuid);
CREATE TABLE public.repairs(id uuid PRIMARY KEY,point_id uuid,num text);
CREATE TABLE public.preorders(id uuid PRIMARY KEY,point_id uuid,num text);
CREATE TABLE public.stock(warehouse_id uuid PRIMARY KEY,qty integer);
CREATE TABLE public.stock_movements(id uuid PRIMARY KEY,warehouse_id uuid,qty integer);
CREATE TABLE public.stock_docs(id uuid PRIMARY KEY,wh_from uuid,wh_to uuid);
CREATE TABLE public.units(id uuid PRIMARY KEY,warehouse_id uuid);
CREATE TABLE public.cash_ops(id uuid PRIMARY KEY,shift_id uuid,ref text);
CREATE TABLE public.fin_ops(id uuid PRIMARY KEY,account_id uuid,to_account_id uuid);
\ir ../../db/migrations/0012_pilot_legacy_fence.sql

DO $test$
DECLARE p uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); hall uuid:=gen_random_uuid(); annex uuid:=gen_random_uuid();
 shared uuid:=gen_random_uuid(); old_shift uuid:=gen_random_uuid(); previous_sale uuid:=gen_random_uuid();
 root_account uuid:=gen_random_uuid(); ext_account uuid:=gen_random_uuid(); unit uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.points VALUES(p,hall,annex),(other,NULL,NULL);
 INSERT INTO public.warehouses VALUES(hall,p),(annex,NULL),(shared,NULL);
 INSERT INTO icase_next."Store"(id,name) VALUES(p,'Пилотная точка');
 INSERT INTO public.shifts VALUES(old_shift,p,'closed');
 INSERT INTO public.sales VALUES(previous_sale,NULL,annex,NULL,'П-РЕПЕТИЦИЯ');
 INSERT INTO public.stock VALUES(hall,5),(annex,2),(shared,671);
 INSERT INTO public.fin_accounts VALUES(root_account,p),(ext_account,other);
 INSERT INTO public.units VALUES(unit,hall);
 INSERT INTO public.repairs VALUES(gen_random_uuid(),p,'Р-РЕПЕТИЦИЯ');
 INSERT INTO public.preorders VALUES(gen_random_uuid(),p,'ПЗ-РЕПЕТИЦИЯ');
 -- Writes remain open while the new scope is still disabled.
 UPDATE public.stock SET qty=6 WHERE warehouse_id=hall;
 ASSERT (SELECT qty=6 FROM public.stock WHERE warehouse_id=hall);

 INSERT INTO public.icase_legacy_cutover(point_id) VALUES(p);
 UPDATE icase_next."Store" SET "workflowUiEnabled"=true WHERE id=p;
 BEGIN
   INSERT INTO public.shifts VALUES(gen_random_uuid(),p,'open');
   RAISE EXCEPTION 'Enabled point reopened the legacy shift';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   INSERT INTO public.sales VALUES(gen_random_uuid(),NULL,hall,NULL,'П-СТАРЫЙ-БРАУЗЕР');
   RAISE EXCEPTION 'Enabled point accepted legacy checkout through warehouse';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   UPDATE public.stock SET qty=99 WHERE warehouse_id=annex;
   RAISE EXCEPTION 'Point-mapped warehouse without owner bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   UPDATE public.units SET warehouse_id=shared WHERE id=unit;
   RAISE EXCEPTION 'Change of source warehouse bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   INSERT INTO public.stock_docs VALUES(gen_random_uuid(),shared,hall);
   RAISE EXCEPTION 'Transfer destination bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   INSERT INTO public.returns VALUES(gen_random_uuid(),previous_sale,NULL);
   RAISE EXCEPTION 'Existing receipt reference bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   INSERT INTO public.cash_ops VALUES(gen_random_uuid(),NULL,'Р-РЕПЕТИЦИЯ');
   RAISE EXCEPTION 'Existing repair reference bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   INSERT INTO public.cash_ops VALUES(gen_random_uuid(),NULL,'П-РЕПЕТИЦИЯ');
   RAISE EXCEPTION 'Legacy receipt number bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   INSERT INTO public.cash_ops VALUES(gen_random_uuid(),old_shift,NULL);
   RAISE EXCEPTION 'Existing shift reference bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   INSERT INTO public.fin_ops VALUES(gen_random_uuid(),ext_account,root_account);
   RAISE EXCEPTION 'Account transfer destination bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   DELETE FROM public.preorders WHERE point_id=p;
   RAISE EXCEPTION 'Legacy document delete bypassed the fence';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 INSERT INTO public.shifts VALUES(gen_random_uuid(),other,'open');
 UPDATE public.stock SET qty=670 WHERE warehouse_id=shared;
 ASSERT (SELECT qty=670 FROM public.stock WHERE warehouse_id=shared);
 ASSERT (SELECT qty=6 FROM public.stock WHERE warehouse_id=hall);

 -- Pausing the new register must not automatically reactivate the legacy register.
 UPDATE icase_next."Store" SET "workflowUiEnabled"=false WHERE id=p;
 BEGIN
   UPDATE public.stock SET qty=8 WHERE warehouse_id=hall;
   RAISE EXCEPTION 'Pause reopened the legacy register';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 ASSERT NOT has_table_privilege('authenticated','public.icase_legacy_cutover','UPDATE');
 -- The isolated fixture simulates a deliberate rollback after reconciliation.
 DELETE FROM public.icase_legacy_cutover WHERE point_id=p;
 UPDATE public.stock SET qty=7 WHERE warehouse_id=hall;
 ASSERT (SELECT qty=7 FROM public.stock WHERE warehouse_id=hall);
 ASSERT NOT has_function_privilege('anon','public.icase_fence_legacy_ledger()','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','public.icase_fence_legacy_ledger()','EXECUTE');
 RAISE NOTICE 'Legacy protection: sales, shifts, warehouse changes, refunds, cash, finance, and other points verified';
END
$test$;
ROLLBACK;
