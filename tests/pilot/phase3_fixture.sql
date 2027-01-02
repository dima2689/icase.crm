insert into auth.users(id) values ('bad55000-0000-4000-8000-000000000001'),('bad55000-0000-4000-8000-000000000002'),('bad55000-0000-4000-8000-000000000003');
insert into points(id,name) values ('bad55000-0000-4000-8000-000000000010','QA retail'),('bad55000-0000-4000-8000-000000000011','QA other');
insert into staff(id,full_name,role,point_id) values
  ('bad55000-0000-4000-8000-000000000001','QA admin','owner',null),
  ('bad55000-0000-4000-8000-000000000003','QA colleague','seller','bad55000-0000-4000-8000-000000000010'),
  ('bad55000-0000-4000-8000-000000000002','QA seller','seller','bad55000-0000-4000-8000-000000000010');
insert into warehouses(id,name,point_id) values
  ('bad55000-0000-4000-8000-000000000020','QA cash','bad55000-0000-4000-8000-000000000010'),
  ('bad55000-0000-4000-8000-000000000021','QA web',null);
update points set cash_wh='bad55000-0000-4000-8000-000000000020' where id='bad55000-0000-4000-8000-000000000010';
update settings set site_reserve_wh='bad55000-0000-4000-8000-000000000021' where id=1;
insert into shifts(point_id,num,open_cash) values ('bad55000-0000-4000-8000-000000000010','QA reserve',0);
insert into products(id,name,price) values ('bad55000-0000-4000-8000-000000000030','QAhold',100);
insert into customers(id,name) values ('bad55000-0000-4000-8000-000000000040','QA hold');
insert into products(id,name,price,track_serial) values ('bad55000-0000-4000-8000-000000000031','QAserial',100,true);
insert into storage.objects(bucket_id,name) values('repair-photos','intake/mock-11.jpg');
insert into stock_movements(product_id,warehouse_id,type,qty,ref)
  values ('bad55000-0000-4000-8000-000000000030','bad55000-0000-4000-8000-000000000020','in',3,'QA');
