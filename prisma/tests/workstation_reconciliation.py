"""Verify the cutover report against isolated source and target balances."""
import json
import subprocess
import uuid

from workstation_ui import DB, ROOT, sql


def report_from(script, point):
    response = subprocess.check_output(["psql",DB,"-XqAt","-v","ON_ERROR_STOP=1","-v",f"point={point}",
                                        "-f",str(ROOT/"prisma"/script)],text=True)
    return json.loads(response)


def reconcile(point):
    return report_from("reconcile_point.sql", point)


def verify():
    # Legacy contract from db/schema.sql; the workflow database is already migrated.
    point,hall,shared,test_wallet,actor,variant,model = (str(uuid.uuid4()) for _ in range(7))
    params=dict(s=point,wh=hall,shared=shared,wallet=test_wallet,actor=actor,v=variant,m=model)
    sql("""
     CREATE TABLE public.staff(id uuid PRIMARY KEY, full_name text, point_id uuid, role text, is_active boolean);
     CREATE TABLE public.categories(id uuid PRIMARY KEY, name text, parent_id uuid);
     CREATE TABLE public.points(id uuid PRIMARY KEY,cash_wh uuid,service_wh uuid,is_active boolean DEFAULT true,name text DEFAULT 'Точка источника');
     CREATE TABLE public.warehouses(id uuid PRIMARY KEY,name text,point_id uuid,is_active boolean DEFAULT true);
     CREATE TABLE public.products(id uuid PRIMARY KEY,track_serial boolean,ownership text, name text DEFAULT 'Товар', brand text, category_id uuid,
       sku text, barcode text, memory text, color text, attrs jsonb DEFAULT '{}', price numeric DEFAULT 250,
       min_qty int DEFAULT 0, cost numeric DEFAULT 100, condition text DEFAULT 'Новый', is_archived boolean DEFAULT false);
     CREATE TABLE public.stock(warehouse_id uuid,product_id uuid,qty int);
     CREATE TABLE public.units(id uuid PRIMARY KEY,warehouse_id uuid,product_id uuid,status text,cost numeric,price numeric,battery_health int,imei text,imei2 text,serial_no text, condition text, kit text, created_at timestamptz DEFAULT now());
     CREATE TABLE public.preorders(id uuid PRIMARY KEY,num text,point_id uuid,status text,price numeric DEFAULT 100);
     CREATE TABLE public.repairs(id uuid PRIMARY KEY,num text,point_id uuid,status text);
     CREATE TABLE public.cash_ops(shift_id uuid,ref text,type text,method text,amount numeric,created_at timestamptz);
     CREATE TABLE public.shifts(id uuid PRIMARY KEY,point_id uuid,status text,open_cash numeric,counted_cash numeric,opened_at timestamptz);
     CREATE TABLE public.fin_accounts(id uuid PRIMARY KEY,point_id uuid,kind text,opening numeric,noncash boolean,created_at timestamptz,is_active boolean);
     CREATE TABLE public.fin_ops(account_id uuid,to_account_id uuid,kind text,amount numeric,cancelled_at timestamptz);
     INSERT INTO public.points VALUES(:'s',:'wh',null);
     INSERT INTO public.warehouses VALUES(:'wh','Зал',:'s'),(:'shared','Общий',null);
     INSERT INTO public.products VALUES(:'v',false,'own');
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
    source=report_from("check_pilot_source.sql",point)
    assert source["inventoryChecksPassed"] and source["sharedStockOutsidePoint"][0]["quantity"]==10,source
    report=reconcile(point)
    assert report["pointBalancesMatch"] and report["sharedWarehousesOutsidePoint"]==[{"name":"Общий","qty":10}],report
    # Equal quantities and retail totals must still detect a swapped serial, cost or unit-specific price.
    params.update(unit=str(uuid.uuid4()),sv=str(uuid.uuid4()),sm=str(uuid.uuid4()))
    sql("""INSERT INTO public.stock VALUES(:'wh',:'sv',1);
       INSERT INTO public.products VALUES(:'sv',true,'own');
       INSERT INTO public.units VALUES(:'unit',:'wh',:'sv','in_stock',150,249.50,97,null,null,'SN-FIXTURE');
       SET search_path=icase_next,pg_catalog;
       INSERT INTO "ProductModel"(id,name,tracking) VALUES(:'sm','Телефон сверки','SERIALIZED');
       INSERT INTO "ModelVariant"(id,"modelId",name,"retailPrice") VALUES(:'sv',:'sm','Телефон сверки',250);
       INSERT INTO "ProductSerialItem"(id,"variantId","warehouseId",state,condition,"purchasePriceRub","retailPriceRub","sourceAmount","exchangeRate","batteryHealth")
         VALUES(:'unit',:'sv',wf_wh(:'s','SHOWROOM'),'IN_STOCK_USED','USED',150,249.50,150,1,97);
       INSERT INTO "SerialIdentifier" VALUES('SN-FIXTURE',:'unit','SERIAL');""",**params)
    assert reconcile(point)["pointBalancesMatch"]
    assert report_from("check_pilot_source.sql",point)["inventoryChecksPassed"]
    sql("UPDATE public.units SET status='reserved' WHERE id=:'unit'",**params)
    source=report_from("check_pilot_source.sql",point)
    assert source["inventoryChecksPassed"] and source["serialStates"][0]["state"]=="reserved",source
    sql("UPDATE public.units SET status='in_stock' WHERE id=:'unit'",**params)
    sql("""UPDATE public.stock SET qty=2 WHERE product_id=:'sv';
           UPDATE public.units SET imei='invalid' WHERE id=:'unit'""",**params)
    source=report_from("check_pilot_source.sql",point)
    assert {r["reason"] for r in source["inventoryIssues"]}=={"serialCountMismatch","invalidImei"},source
    assert "invalid" not in [r["key"] for r in source["inventoryIssues"]]
    sql("""UPDATE public.stock SET qty=1 WHERE product_id=:'sv';
           UPDATE public.units SET imei=null WHERE id=:'unit'""",**params)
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
    # Legacy opening cash: 150 + 250 cash; a cancelled finance operation on a shared bank stays outside the point.
    sql("""INSERT INTO public.fin_accounts VALUES(gen_random_uuid(),null,'bank',500,true,now(),true);
           INSERT INTO public.cash_ops VALUES(null,'ПЗ-СВЕРКА','refund','card',-5,now());""")
    finance=report_from("check_pilot_finance.sql",point)
    assert finance["sourceChecksPassed"] and finance["sharedWalletsOutsidePoint"]==1,finance
    assert finance["cashShift"]=={"status":"open","accountingBalanceRub":400},finance
    assert finance["wallets"]==[{"kind":"drawer","openingRub":400,"usesSharedNoncash":False}],finance
    assert finance["advanceSummary"]==[{"kind":"PREORDER","openDocuments":1,"withAdvance":1,"positiveRub":70,"negativeRub":0}],finance
    sql("""UPDATE public.preorders SET price=50 WHERE point_id=:'s';
           INSERT INTO public.fin_accounts VALUES(gen_random_uuid(),:'s','bank',0,true,now(),true);""",**params)
    finance=report_from("check_pilot_finance.sql",point)
    assert not finance["sourceChecksPassed"] and set(finance["issues"])=={"preorderOverpaid","noncashAccountRequiresAllocation"},finance
    assert report_from("check_pilot_finance.sql",str(uuid.uuid4()))["issues"]==["pointMissingOrInactive"]
    print("OK: shared stock stays separate, mismatched SKU, unapplied advance, wallet and missing store detected")

def rehearse_inventory():
    ids = {name: str(uuid.uuid4()) for name in ("point", "hall", "actor", "batch", "serial", "unit", "shared")}
    sql("""
      INSERT INTO public.points VALUES(:'point',:'hall',null);
      INSERT INTO public.warehouses VALUES(:'hall','Зал репетиции',:'point'),(:'shared','Внешний склад репетиции',null);
      INSERT INTO public.staff VALUES(:'actor','Владелец репетиции',null,'owner',true);
      INSERT INTO public.products(id,track_serial,ownership) VALUES(:'batch',false,'own'),(:'serial',true,'own');
      INSERT INTO public.stock VALUES(:'hall',:'batch',5),(:'hall',:'serial',1),(:'shared',:'batch',671);
      INSERT INTO public.units(id,warehouse_id,product_id,status,cost,price,battery_health,serial_no,condition)
        VALUES(:'unit',:'hall',:'serial','in_stock',123.45,239.50,88,'fixture-serial','Б/у');
      """,**ids)
    # The real PostgreSQL transaction builds the opening entries, checks them and rolls them back.
    def run():
        return subprocess.run(["psql",DB,"-XqAt","-v",f"point={ids['point']}","-v",f"actor={ids['actor']}",
                              "-f",str(ROOT/"prisma/rehearse_pilot_inventory.sql")],text=True,capture_output=True)
    result=run()
    assert result.returncode==0,result.stderr
    report=json.loads(result.stdout)
    assert report=={"point":ids["point"],"inventoryMatched":True,"quantity":6,"serialItems":1,"openingDocuments":1,"rolledBack":True},report
    assert sql("""SELECT count(*) FROM icase_next."Store" WHERE id=:'point'""",**ids)=="0"
    sql("UPDATE public.units SET status='reserved' WHERE id=:'unit'",**ids)
    result=run()
    assert result.returncode!=0 and "Резерв" in result.stderr,result
    assert sql("""SELECT count(*) FROM icase_next."Store" WHERE id=:'point'""",**ids)=="0"


if __name__=="__main__":
    verify()
    rehearse_inventory()
