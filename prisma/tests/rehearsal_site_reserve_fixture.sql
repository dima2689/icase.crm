-- No real order data. Use with rehearsal_source_fixture.sql on a disposable source.
\if :seed_orders
\else
ALTER TABLE public.units ADD COLUMN last_ref text;
CREATE TABLE public.settings(id int PRIMARY KEY, site_reserve_wh uuid);
CREATE TABLE public.site_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text, items jsonb,
  num text, paid boolean, private_marker text DEFAULT 'UNEXPORTED-TEST-CONTACT');
INSERT INTO public.warehouses VALUES ('ea88c5c0-ed22-438c-a718-aece5639d98e',NULL,true);
INSERT INTO public.settings VALUES (1,'ea88c5c0-ed22-438c-a718-aece5639d98e');
\endif
\if :seed_orders
INSERT INTO public.points VALUES ('f11214d1-4353-4cfb-b2f3-be1992ea7a01','Outside',NULL,
 '78920e4b-1fb0-4b13-9018-ab0106887752',true);
INSERT INTO public.warehouses VALUES
 ('f11214d1-4353-4cfb-b2f3-be1992ea7a02','f11214d1-4353-4cfb-b2f3-be1992ea7a01',true),
 ('78920e4b-1fb0-4b13-9018-ab0106887752',:'point',true);
WITH fixture AS (
  SELECT '23fb8e0a-f96b-4fc8-85e1-aee1cd690a56' AS product,
    '1afbd260-e0e7-4a01-b174-e8438a64e10a' AS local,
    'f11214d1-4353-4cfb-b2f3-be1992ea7a02' AS outside,
    '78920e4b-1fb0-4b13-9018-ab0106887752' AS shared
)
INSERT INTO public.site_orders(status,items,paid)
SELECT status,jsonb_build_array(jsonb_build_object('product_id',product,'from',allocations)),paid
FROM fixture CROSS JOIN LATERAL (VALUES
  ('new', jsonb_build_array(jsonb_build_object('wh',local,'qty',1)),true),
  ('confirmed',jsonb_build_array(jsonb_build_object('wh',outside,'qty',1)),true),
  ('new',jsonb_build_array(jsonb_build_object('wh',local,'qty',1),jsonb_build_object('wh',outside,'qty',1)),false),
  ('new',jsonb_build_array(jsonb_build_object('wh',shared,'qty',1)),false),
  ('new',jsonb_build_array(jsonb_build_object('wh','malformed-origin','qty','-7')),false),
  ('new','[]'::jsonb,false),
  ('done',jsonb_build_array(jsonb_build_object('wh',local,'qty',40)),false)
) o(status,allocations,paid);
INSERT INTO public.site_orders(status,items,paid) VALUES ('new','null',false);
-- Same overall stock quantity as expected, wrong product split.
INSERT INTO public.stock VALUES
 ('ea88c5c0-ed22-438c-a718-aece5639d98e','23fb8e0a-f96b-4fc8-85e1-aee1cd690a56',4),
 ('ea88c5c0-ed22-438c-a718-aece5639d98e','dbcb0ee1-9445-4877-8156-8a56ffe228d1',1);
\endif
