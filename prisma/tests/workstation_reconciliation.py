"""Verify the cutover report against isolated source and target balances."""
import json
import subprocess
import uuid

from workstation_ui import DB, ROOT, sql


def reconcile(point):
    response = subprocess.check_output(["psql",DB,"-XqAt","-v","ON_ERROR_STOP=1","-v",f"point={point}",
                                        "-f",str(ROOT/"prisma/reconcile_point.sql")],text=True)
    return json.loads(response)


def verify():
    # Legacy contract from db/schema.sql; the workflow database is already migrated.
    point,hall,shared,test_wallet,actor,variant,model = (str(uuid.uuid4()) for _ in range(7))
    params=dict(s=point,wh=hall,shared=shared,wallet=test_wallet,actor=actor,v=variant,m=model)
    sql("""
     CREATE TABLE public.points(id uuid PRIMARY KEY,cash_wh uuid,service_wh uuid);
     CREATE TABLE public.warehouses(id uuid PRIMARY KEY,name text,point_id uuid);
     CREATE TABLE public.stock(warehouse_id uuid,product_id uuid,qty int);
     CREATE TABLE public.units(id uuid PRIMARY KEY,warehouse_id uuid,product_id uuid,status text,cost numeric,price numeric,battery_health int,imei text,imei2 text,serial_no text);
     CREATE TABLE public.preorders(id uuid PRIMARY KEY,num text,point_id uuid,status text);
     CREATE TABLE public.repairs(id uuid PRIMARY KEY,num text,point_id uuid,status text);
     CREATE TABLE public.cash_ops(shift_id uuid,ref text,type text,method text,amount numeric,created_at timestamptz);
     CREATE TABLE public.shifts(id uuid PRIMARY KEY,point_id uuid,status text,open_cash numeric,counted_cash numeric,opened_at timestamptz);
     CREATE TABLE public.fin_accounts(id uuid PRIMARY KEY,point_id uuid,kind text,opening numeric,noncash boolean,created_at timestamptz,is_active boolean);
     CREATE TABLE public.fin_ops(account_id uuid,to_account_id uuid,kind text,amount numeric,cancelled_at timestamptz);
     INSERT INTO public.points VALUES(:'s',:'wh',null);
     INSERT INTO public.warehouses VALUES(:'wh','Зал',:'s'),(:'shared','Общий',null);
     INSERT INTO public.stock VALUES(:'shared',:'v',10);
     INSERT INTO public.fin_accounts VALUES(:'wallet',:'s','drawer',0,false,now(),true);
     INSERT INTO public.shifts VALUES(gen_random_uuid(),:'s','open',150,null,now());
     INSERT INTO public.cash_ops SELECT id,null,'sale','cash',250,now() FROM public.shifts WHERE point_id=:'s';
     SET search_path=icase_next,pg_catalog;
     INSERT INTO "Store"(id,name) VALUES(:'s','Стенд сверки');
     INSERT INTO "Wallet"(id,"storeId",kind,name,"openingBalance") VALUES(:'wallet',:'s','KKT_CASH','Ящик',400);
     INSERT INTO "ProductModel"(id,name,tracking) VALUES(:'m','Кабель сверки','BATCH_FIFO');
     INSERT INTO "ModelVariant"(id,"modelId",name,"retailPrice") VALUES(:'v',:'m','Кабель сверки',100);
     """,**params)
    report=reconcile(point)
    assert report["pointBalancesMatch"] and report["sharedWarehousesOutsidePoint"]==[{"name":"Общий","qty":10}],report
    # Equal quantities and retail totals must still detect a swapped serial, cost or unit-specific price.
    params.update(unit=str(uuid.uuid4()),sv=str(uuid.uuid4()),sm=str(uuid.uuid4()))
    sql("""INSERT INTO public.stock VALUES(:'wh',:'sv',1);
       INSERT INTO public.units VALUES(:'unit',:'wh',:'sv','in_stock',150,249.50,97,null,null,'SN-FIXTURE');
       SET search_path=icase_next,pg_catalog;
       INSERT INTO "ProductModel"(id,name,tracking) VALUES(:'sm','Телефон сверки','SERIALIZED');
       INSERT INTO "ModelVariant"(id,"modelId",name,"retailPrice") VALUES(:'sv',:'sm','Телефон сверки',250);
       INSERT INTO "ProductSerialItem"(id,"variantId","warehouseId",state,condition,"purchasePriceRub","retailPriceRub","sourceAmount","exchangeRate","batteryHealth")
         VALUES(:'unit',:'sv',wf_wh(:'s','SHOWROOM'),'IN_STOCK_USED','USED',150,249.50,150,1,97);
       INSERT INTO "SerialIdentifier" VALUES('SN-FIXTURE',:'unit','SERIAL');""",**params)
    assert reconcile(point)["pointBalancesMatch"]
    sql("""UPDATE public.units SET serial_no='SN-OTHER',cost=149,price=250 WHERE id=:'unit'""",**params)
    report=reconcile(point)
    assert not report["pointBalancesMatch"] and not report["discrepancies"],report
    assert report["serialDiscrepancies"]==[{"id":params["unit"],"fields":["identifiers","purchasePrice","unitPrice"]}],report
    assert "SN-OTHER" not in json.dumps(report)
    sql("""UPDATE public.units SET serial_no='SN-FIXTURE',cost=150,price=249.50 WHERE id=:'unit'""",**params)
    sql("INSERT INTO public.stock VALUES(:'wh',:'v',2)",**params)
    report=reconcile(point)
    assert not report["pointBalancesMatch"] and report["discrepancies"][0]["old"]==2,report
    sql("""INSERT INTO public.preorders VALUES(gen_random_uuid(),'ПЗ-СВЕРКА',:'s','waiting');
        INSERT INTO public.cash_ops VALUES(null,'ПЗ-СВЕРКА','prepay','card',75,now());
        UPDATE icase_next."Wallet" SET "openingBalance"=0 WHERE id=:'wallet'""",**params)
    report=reconcile(point)
    assert {v["kind"] for v in report["discrepancies"]}=={"stock","wallet","advance"},report
    assert not reconcile(str(uuid.uuid4()))["pointBalancesMatch"]
    print("OK: shared stock stays separate, mismatched SKU, unapplied advance, wallet and missing store detected")


if __name__=="__main__":
    verify()
