-- Полная выгрузка среза цен конкурентов (`p_query = '*'`) для карточки товара,
-- массового выравнивания цен и раздела «Анализ цен» (наша закупка vs поставщики vs iCase vs iPhoriya).

create or replace function public.market_prices_search(p_query text default '')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  snapshot public.market_price_snapshot%rowtype;
  query text := btrim(coalesce(p_query, ''));
  is_all boolean := (query = '*');
  norm_q text;
  items jsonb := '[]'::jsonb;
  more boolean := false;
  total_variants integer := 0;
begin
  if not public.has_role('owner', 'manager', 'seller', 'storekeeper') then
    raise insufficient_privilege using message = 'Нет доступа к ценам конкурентов';
  end if;
  if length(query) > 100 then raise exception 'Слишком длинный запрос'; end if;
  select * into snapshot from public.market_price_snapshot where singleton;
  if not found then
    return jsonb_build_object('sourceAt', null, 'totalVariants', 0, 'items', items, 'more', false);
  end if;
  total_variants := jsonb_array_length(snapshot.variants);

  if is_all then
    with full_list as (
      select item
        from jsonb_array_elements(snapshot.variants) as item
       order by lower(coalesce(item->>'model', '')), coalesce(item->>'memory', ''),
                coalesce(item->>'variant', ''), coalesce(item->>'color', '')
       limit 2501
    )
    select coalesce(jsonb_agg(item), '[]'::jsonb) into items from full_list;
    if jsonb_array_length(items) > 2500 then
      more := true;
      items := items - 2500;
    end if;
    return jsonb_build_object(
      'sourceAt', snapshot.source_at,
      'failedSources', snapshot.failed_sources,
      'totalVariants', total_variants,
      'items', items,
      'more', more
    );
  end if;

  if query = '' then
    with ranked as (
      select item
        from jsonb_array_elements(snapshot.variants) as item
        cross join lateral (
          select
            count(*) filter (where coalesce((o->>'inStock')::boolean, false) and coalesce((o->>'eligible')::boolean, false)) as confirmed_cnt,
            count(*) filter (where coalesce((o->>'inStock')::boolean, false)) as stock_cnt
          from jsonb_array_elements(coalesce(item->'offers', '[]'::jsonb)) as o
        ) as stats
       order by (stats.confirmed_cnt > 0) desc, stats.confirmed_cnt desc, stats.stock_cnt desc,
                lower(coalesce(item->>'model', '')) desc, coalesce(item->>'memory', ''),
                coalesce(item->>'variant', ''), coalesce(item->>'color', '')
       limit 41
    )
    select coalesce(jsonb_agg(item), '[]'::jsonb) into items from ranked;
  elsif length(query) >= 2 then
    norm_q := lower(translate(query, 'Ёё', 'Ее'));
    norm_q := regexp_replace(norm_q, '\mайфон\M', 'iphone', 'g');
    norm_q := regexp_replace(norm_q, '\mсамсунг\M', 'samsung', 'g');
    norm_q := regexp_replace(norm_q, '\m(гэлакси|галакси)\M', 'galaxy', 'g');
    norm_q := regexp_replace(norm_q, '\mпро\M', 'pro', 'g');
    norm_q := regexp_replace(norm_q, '\mмакс\M', 'max', 'g');
    norm_q := regexp_replace(norm_q, '\mультра\M', 'ultra', 'g');
    norm_q := regexp_replace(norm_q, '\mплюс\M', 'plus', 'g');
    norm_q := regexp_replace(norm_q, '\mэйр\M', 'air', 'g');
    norm_q := regexp_replace(norm_q, '\m(dual|2)[[:space:]\-]*e[[:space:]\-]*sim\M', 'esim', 'g');
    norm_q := regexp_replace(norm_q, '\mnano[[:space:]\-]*sim\M', 'sim', 'g');
    norm_q := regexp_replace(norm_q, '\me[[:space:]\-]+sim\M', 'esim', 'g');
    norm_q := regexp_replace(norm_q, '\mе[[:space:]\-]*сим\M', 'esim', 'g');
    norm_q := regexp_replace(norm_q, '\mсим\M', 'sim', 'g');
    norm_q := regexp_replace(norm_q, '([0-9])[[:space:]]*(gb|гб)\M', '\1gb', 'g');
    norm_q := regexp_replace(norm_q, '([0-9])[[:space:]]*(tb|тб)\M', '\1tb', 'g');

    with words as (
      select word from regexp_split_to_table(norm_q, '[[:space:][:punct:]]+') as word
      where word <> ''
    ), matching as (
      select item
        from jsonb_array_elements(snapshot.variants) as item
        cross join lateral (
          select lower(translate(coalesce(item->>'color', ''), 'Ёё', 'Ее')) as c_low
        ) as cmeta
        cross join lateral (
          select regexp_replace(regexp_replace(
            lower(translate(concat_ws(' ',
              item->>'model', item->>'memory', item->>'variant', item->>'color',
              case cmeta.c_low
                when 'голубой' then 'glacier icy blue light blue ледниковый'
                when 'бордовый' then 'burgundy birgundy'
                when 'черный' then 'black night sky'
                when 'белый' then 'white star white'
                when 'серебристый' then 'silver silver shadow'
                when 'серый' then 'gray grey'
                when 'синий' then 'blue navy'
                when 'зеленый' then 'green mint'
                when 'розовый' then 'pink'
                when 'фиолетовый' then 'purple violet cobalt violet'
                when 'желтый' then 'yellow'
                when 'оранжевый' then 'orange'
                when 'красный' then 'red coral'
                when 'золотой' then 'gold'
                when 'лавандовый' then 'lavender'
                when 'бирюзовый' then 'teal'
                when 'коричневый' then 'coffee brown'
                when 'графитовый' then 'graphite'
                when 'бежевый' then 'beige cream'
                else ''
              end
            ), 'Ёё', 'Ее')),
            '([0-9])[[:space:]]*(gb|гб)\M', '\1gb', 'g'), '([0-9])[[:space:]]*(tb|тб)\M', '\1tb', 'g') as value
        ) as normalized
       where exists (select 1 from words)
         and case
           when norm_q ~ '\msim[[:space:]]*[+/&][[:space:]]*esim\M' then lower(item->>'variant') = 'sim+esim'
           when norm_q ~ '\mesim\M' then lower(item->>'variant') = 'esim'
           else true
         end
         and not exists (select 1 from words where strpos(normalized.value, word) = 0)
       order by lower(item->>'model'), item->>'memory', item->>'variant', item->>'color'
       limit 41
    )
    select coalesce(jsonb_agg(item), '[]'::jsonb) into items from matching;
  end if;

  if jsonb_array_length(items) > 40 then
    more := true;
    items := items - 40;
  end if;

  -- Обогащаем выдачу ценой и остатком сопоставимого нового товара из каталога CRM (если ourPrice ещё не задан).
  if jsonb_array_length(items) > 0 then
    with crm_catalog as (
      select
        p.id,
        p.price,
        coalesce((select sum(s.qty) from public.stock s where s.product_id = p.id and s.qty > 0), 0)::integer as qty,
        regexp_replace(regexp_replace(
          lower(translate(concat_ws(' ', p.name, p.model, p.memory, p.color, coalesce(p.attrs::text, '')), 'Ёё', 'Ее')),
          '([0-9])[[:space:]]*(gb|гб)\M', '\1gb', 'g'), '([0-9])[[:space:]]*(tb|тб)\M', '\1tb', 'g') as blob
      from public.products p
      where not coalesce(p.is_archived, false)
        and coalesce(p.condition, 'new') in ('new', 'Новый')
        and coalesce(p.price, 0) > 0
    ), enriched as (
      select
        src.ord,
        case
          when (src.item ? 'ourPrice') and jsonb_typeof(src.item->'ourPrice') = 'number' then src.item
          when matched.min_price is not null then
            src.item || jsonb_build_object('ourPrice', matched.min_price, 'ourStock', matched.sum_qty)
          else src.item
        end as item
      from jsonb_array_elements(items) with ordinality as src(item, ord)
      cross join lateral (
        select
          lower(translate(coalesce(src.item->>'model', ''), 'Ёё', 'Ее')) as m_low,
          regexp_replace(lower(translate(coalesce(src.item->>'model', ''), 'Ёё', 'Ее')), '^samsung\s+', '') as m_short,
          regexp_replace(regexp_replace(
            lower(translate(coalesce(src.item->>'memory', ''), 'Ёё', 'Ее')),
            '([0-9])[[:space:]]*(gb|гб)\M', '\1gb', 'g'), '([0-9])[[:space:]]*(tb|тб)\M', '\1tb', 'g') as mem_low,
          lower(coalesce(src.item->>'variant', '')) as var_low,
          lower(translate(coalesce(src.item->>'color', ''), 'Ёё', 'Ее')) as col_low
      ) as spec
      left join lateral (
        select min(c.price) as min_price, coalesce(sum(c.qty), 0)::integer as sum_qty
        from crm_catalog c
        where spec.m_short <> ''
          and strpos(c.blob, spec.m_short) > 0
          and not (spec.m_low !~ '\m(pro|max|plus|mini|air|ultra|fe|edge)\M'
               and c.blob ~ ('\m' || regexp_replace(spec.m_short, '([+*?^$()|\[\]{}\\])', '\\\1', 'g') || '[[:space:]]+(pro|max|plus|mini|air|ultra|fe|edge)\M'))
          and not (spec.m_low ~ '\mpro\M' and spec.m_low !~ '\mmax\M' and c.blob ~ '\mpro[[:space:]]+max\M')
          and (spec.mem_low = '' or c.blob ~ ('\m' || spec.mem_low || '\M'))
          and case
            when spec.var_low = 'sim+esim' then c.blob ~ '(sim|сим)[[:space:]]*[+/&][[:space:]]*(e-?sim|е-?сим)'
            when spec.var_low = 'esim' then c.blob ~ '\m(e-?sim|е-?сим)\M' and c.blob !~ '(sim|сим)[[:space:]]*[+/&][[:space:]]*(e-?sim|е-?сим)'
            when spec.var_low = '2 sim' then c.blob ~ '\m(2|dual)[[:space:]]*(nano-?)?(sim|сим)\M'
            else true
          end
          and (
            spec.col_low in ('', 'цвет не указан')
            or strpos(c.blob, spec.col_low) > 0
            or (spec.col_low = 'голубой' and c.blob ~ '\m(glacier|icy[[:space:]]+blue|light[[:space:]]+blue|ледников[а-я]*)\M')
            or (spec.col_low = 'бордовый' and c.blob ~ '\mb[iu]rgundy\M')
            or (spec.col_low = 'черный' and c.blob ~ '\m(black|night[[:space:]]+sky)\M')
            or (spec.col_low = 'белый' and c.blob ~ '\m(white|star[[:space:]]+white)\M')
            or (spec.col_low = 'серебристый' and c.blob ~ '\msilver\M')
            or (spec.col_low = 'серый' and c.blob ~ '\mgr[ae]y\M')
            or (spec.col_low = 'синий' and c.blob ~ '\m(blue|navy)\M')
            or (spec.col_low = 'зеленый' and c.blob ~ '\m(green|mint)\M')
            or (spec.col_low = 'фиолетовый' and c.blob ~ '\m(purple|violet)\M')
            or (spec.col_low = 'розовый' and c.blob ~ '\mpink\M')
            or (spec.col_low = 'золотой' and c.blob ~ '\mgold\M')
            or (spec.col_low = 'красный' and c.blob ~ '\m(red|coral)\M')
            or (spec.col_low = 'коричневый' and c.blob ~ '\m(coffee|brown)\M')
          )
      ) as matched on true
    )
    select coalesce(jsonb_agg(item order by ord), '[]'::jsonb) into items from enriched;
  end if;

  return jsonb_build_object(
    'sourceAt', snapshot.source_at,
    'failedSources', snapshot.failed_sources,
    'totalVariants', total_variants,
    'items', items,
    'more', more
  );
end $$;

revoke all on function public.market_prices_search(text) from public, anon, authenticated, service_role;
grant execute on function public.market_prices_search(text) to authenticated;
