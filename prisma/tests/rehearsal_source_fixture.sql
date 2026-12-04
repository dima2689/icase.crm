-- Synthetic legacy source used only inside a disposable, networkless PostgreSQL 17 container.
CREATE TABLE public.points(id uuid, name text, cash_wh uuid, service_wh uuid, is_active boolean);
CREATE TABLE public.warehouses(id uuid, point_id uuid, is_active boolean);
CREATE TABLE public.staff(id uuid, full_name text, point_id uuid, role text, is_active boolean);
CREATE TABLE public.categories(id uuid, parent_id uuid, name text);
CREATE TABLE public.products(id uuid, name text, category_id uuid, brand text, track_serial boolean, condition text,
  ownership text, is_archived boolean, sku text, barcode text, memory text, color text, attrs jsonb, price numeric, cost numeric, min_qty int);
CREATE TABLE public.stock(warehouse_id uuid, product_id uuid, qty int);
CREATE TABLE public.units(id uuid, warehouse_id uuid, product_id uuid, status text, condition text,
  imei text, imei2 text, serial_no text, cost numeric, price numeric, battery_health int, kit text, created_at timestamptz);
CREATE TABLE public.fin_accounts(id uuid,name text,kind text,noncash boolean,point_id uuid,is_active boolean);
CREATE TABLE public.shifts(id uuid,point_id uuid,status text,open_cash numeric,counted_cash numeric,opened_at timestamptz);
CREATE TABLE public.cash_ops(shift_id uuid,method text,amount numeric);
CREATE TABLE public.preorders(id uuid,point_id uuid,num text,status text);
CREATE TABLE public.repairs(id uuid,point_id uuid,status text);
CREATE FUNCTION public.preorder_paid(text) RETURNS numeric LANGUAGE sql STABLE AS 'SELECT 0::numeric';
CREATE FUNCTION public.repair_paid(uuid) RETURNS numeric LANGUAGE sql STABLE AS 'SELECT 0::numeric';
INSERT INTO public.points VALUES (:'point','Тест копии склада','1afbd260-e0e7-4a01-b174-e8438a64e10a',NULL,true);
INSERT INTO public.warehouses VALUES ('1afbd260-e0e7-4a01-b174-e8438a64e10a',:'point',true);
INSERT INTO public.staff VALUES (:'actor','Владелец тестовой копии',NULL,'owner',true);
INSERT INTO public.products(id,name,track_serial,ownership,is_archived,attrs,price,cost,min_qty)
  VALUES ('23fb8e0a-f96b-4fc8-85e1-aee1cd690a56','Кабель теста копии',false,'own',false,'{}',500,150,0);
INSERT INTO public.stock VALUES ('1afbd260-e0e7-4a01-b174-e8438a64e10a','23fb8e0a-f96b-4fc8-85e1-aee1cd690a56',5);
INSERT INTO public.fin_accounts VALUES ('0426dcdb-731a-46be-a442-714ae191c09b','Касса теста копии','drawer',false,:'point',true);
INSERT INTO public.shifts VALUES ('71ddfa09-3816-4dce-a249-9ed5cfaf4dea',:'point','open',400,NULL,now());
INSERT INTO public.cash_ops VALUES ('71ddfa09-3816-4dce-a249-9ed5cfaf4dea','cash',590);
