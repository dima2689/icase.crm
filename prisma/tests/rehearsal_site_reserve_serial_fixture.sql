-- An outside-point order so only the exact serial mismatch requires review.
TRUNCATE public.site_orders, public.units;
DELETE FROM public.stock WHERE warehouse_id='ea88c5c0-ed22-438c-a718-aece5639d98e';
INSERT INTO public.products(id,name,track_serial) VALUES ('00309834-ee0f-403d-95bc-45eaa48a0181','Synthetic phone',true);
INSERT INTO public.stock VALUES ('ea88c5c0-ed22-438c-a718-aece5639d98e','00309834-ee0f-403d-95bc-45eaa48a0181',2);
INSERT INTO public.site_orders(status,num,paid,items) VALUES ('new','TEST-1',false,
  '[{"product_id":"00309834-ee0f-403d-95bc-45eaa48a0181","unit_id":"39d70a29-7cf8-4e63-b423-f7fdbccd4faa","from":[{"wh":"f11214d1-4353-4cfb-b2f3-be1992ea7a02","qty":1}]},
    {"product_id":"00309834-ee0f-403d-95bc-45eaa48a0181","from":[{"wh":"f11214d1-4353-4cfb-b2f3-be1992ea7a02","qty":1,"unit":"4190658a-8d9b-4054-9f5c-519824f04d4b"}]}]');
INSERT INTO public.units(id,warehouse_id,product_id,status,last_ref) VALUES
 ('30623387-c15a-40d6-b2d8-8bdd1090ca99','ea88c5c0-ed22-438c-a718-aece5639d98e','00309834-ee0f-403d-95bc-45eaa48a0181','reserved','TEST-1'),
 ('4190658a-8d9b-4054-9f5c-519824f04d4b','ea88c5c0-ed22-438c-a718-aece5639d98e','00309834-ee0f-403d-95bc-45eaa48a0181','reserved','TEST-1');
