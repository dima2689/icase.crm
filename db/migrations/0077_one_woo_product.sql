-- Read a single pending product for review. Only a matching confirmation
-- may take that exact job, under the same lock as the batch worker.
create or replace function public.site_one_product(p_product uuid, p_confirm text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  j integration_jobs; st settings; wh warehouses; feed jsonb; snapshot jsonb; stamp text;
begin
  if p_product is null then return null; end if;
  if p_confirm is not null then
    if not pg_try_advisory_xact_lock(197,1) or exists(select from integration_jobs
        where target='woocommerce' and status='pending' and leased_until>now()) then return null; end if;
    perform 1 from integration_jobs where target='woocommerce' and action='sync_product'
      and status='pending' and payload=jsonb_build_object('product_id',p_product) for update;
  end if;
  begin
    select * into strict j from integration_jobs where target='woocommerce' and action='sync_product'
      and status='pending' and payload=jsonb_build_object('product_id',p_product);
  exception when no_data_found or too_many_rows then return null; end;
  if j.delivery is not null then return null; end if;
  select * into st from settings where id=1;
  if st.site_mode is distinct from 'woocommerce' or st.site_sync is not true
    or cardinality(st.site_warehouses) is distinct from 1 then return null; end if;
  select * into wh from warehouses where id=st.site_warehouses[1] and retail_warehouse(id);
  if not found then return null; end if;
  feed:=site_feed(array[p_product]);
  if jsonb_array_length(feed) is distinct from 1 or feed->0->>'kind' is distinct from 'product'
     or feed->0->>'visible' is distinct from 'true' or nullif(trim(feed->0->>'sku'),'') is null
     or feed->0->>'sku' like 'msi-woo:%' then return null; end if;
  snapshot:=jsonb_build_object('job',j.id,'attempts',j.attempts,'item',feed->0,
    'warehouse',jsonb_build_object('id',wh.id,'name',wh.name),
    'url',st.site_url,'fields',st.site_fields,'new_status',st.site_new_status);
  stamp:=encode(sha256(convert_to(snapshot::text,'UTF8')),'hex');
  if p_confirm is null then return snapshot||jsonb_build_object('stamp',stamp); end if;
  if stamp<>p_confirm then return null; end if;
  update integration_jobs set delivery=gen_random_uuid(),leased_until=now()+interval '5 minutes',attempts=attempts+1
    where id=j.id and status='pending' and delivery is null returning * into j;
  if not found then return null; end if;
  return snapshot||jsonb_build_object('delivery',j.delivery);
end $$;
revoke all on function public.site_one_product(uuid,text) from public,anon,authenticated;
grant execute on function public.site_one_product(uuid,text) to service_role;
