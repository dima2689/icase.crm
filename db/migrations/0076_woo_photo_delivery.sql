-- Never repeat a media import after an uncertain response. Only the exchange
-- worker can claim a delivery or record its Woo product and ordered image IDs.
create table if not exists public.site_photo_deliveries (
  source_key text primary key check (length(source_key)=64),
  woo_id bigint check (woo_id>0),
  media bigint[],
  check ((woo_id is null)=(media is null))
);
alter table public.site_photo_deliveries enable row level security;
revoke all on public.site_photo_deliveries from public,anon,authenticated;

create or replace function public.site_photo_state(
  p_key text, p_claim boolean default false, p_woo bigint default null, p_media bigint[] default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r site_photo_deliveries;
begin
  if p_claim then
    insert into site_photo_deliveries(source_key) values(p_key) on conflict do nothing;
    if found then return '{"first":true}'::jsonb; end if;
  end if;
  if p_media is not null then
    if p_woo is null or cardinality(p_media)=0 or exists(select from unnest(p_media) x where x is null or x<=0)
      or cardinality(p_media)<>(select count(distinct x) from unnest(p_media) x) then
      raise exception 'Неверные номера фото';
    end if;
    update site_photo_deliveries set woo_id=p_woo,media=p_media where source_key=p_key
      and (woo_id is null or (woo_id=p_woo and media=p_media));
    if not found then raise exception 'Сверьте привязку фото'; end if;
  end if;
  select * into r from site_photo_deliveries where source_key=p_key;
  if not found then return '{}'::jsonb; end if;
  return jsonb_build_object('pending',r.woo_id is null,'woo',r.woo_id,'media',r.media);
end $$;
revoke all on function public.site_photo_state(text,boolean,bigint,bigint[]) from public,anon,authenticated;
grant execute on function public.site_photo_state(text,boolean,bigint,bigint[]) to service_role;
