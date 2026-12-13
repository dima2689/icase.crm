-- Private text must never be included in repair_history, audit, or customer documents.
create table public.repair_private_comments (
  id uuid primary key,
  repair_id uuid not null references public.repairs(id) on delete cascade,
  author_id uuid not null references public.staff(id),
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index repair_private_by_order on public.repair_private_comments(repair_id, created_at desc);
alter table public.repair_private_comments enable row level security;
revoke all on public.repair_private_comments from public,anon,authenticated,service_role;

create function public.repair_private_list(p_id uuid)
returns table(id uuid,author_id uuid,body text,created_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select c.id,c.author_id,c.body,c.created_at
  from repair_private_comments c join repairs r on r.id=c.repair_id
  where c.repair_id=p_id and auth.uid() is not null
    and has_role('owner','manager','seller','master') and can_work_at(r.point_id)
    and (c.author_id=auth.uid() or has_role('owner'))
  order by c.created_at desc,c.id
$$;

create function public.repair_private_add(p_id uuid,p_request uuid,p_body text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare current_status repair_status;
begin
  if auth.uid() is null or has_role('owner','manager','seller','master') is not true then
    raise exception 'Нет доступа к заказу' using errcode='42501';
  end if;
  select status into current_status from repairs where id=p_id and can_work_at(point_id) for update;
  if not found then
    raise exception 'Нет доступа к заказу' using errcode='42501';
  end if;
  if p_request is null or p_body is null or length(btrim(p_body)) not between 1 and 4000 then
    raise exception 'Введите комментарий до 4000 символов' using errcode='23514';
  end if;
  -- An acknowledged write may be retried after the order was closed.
  if exists (select 1 from repair_private_comments where id=p_request
      and repair_id=p_id and author_id=auth.uid() and body=btrim(p_body)) then
    return p_request;
  end if;
  if current_status in ('done','cancel') and has_role('owner','manager') is not true then
    raise exception 'Ремонт закрыт — менять может управляющий' using errcode='42501';
  end if;
  insert into repair_private_comments(id,repair_id,author_id,body)
    values(p_request,p_id,auth.uid(),btrim(p_body)) on conflict(id) do nothing;
  if not found then
    raise exception 'Номер комментария уже занят' using errcode='23505';
  end if;
  return p_request;
end $$;
revoke all on function public.repair_private_list(uuid), public.repair_private_add(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.repair_private_list(uuid), public.repair_private_add(uuid,uuid,text) to authenticated;
