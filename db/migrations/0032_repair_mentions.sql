-- Notifications reference shared history only. No client access to raw inbox data.
create table public.repair_mentions (
  id uuid primary key default gen_random_uuid(),
  history_id bigint not null references public.repair_history(id) on delete cascade,
  recipient_id uuid not null references public.staff(id) on delete cascade,
  request_id uuid not null,
  read_at timestamptz,
  unique(history_id,recipient_id)
);
create index repair_mentions_inbox on public.repair_mentions(recipient_id,history_id desc);
create index repair_mentions_retry on public.repair_mentions(request_id);
alter table public.repair_mentions enable row level security;
revoke all on public.repair_mentions from public,anon,authenticated,service_role;

create function public.repair_mention_add(p_id uuid,p_request uuid,p_body text,p_recipients uuid[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r repairs; hid bigint; recipients uuid[]; previous uuid[]; old_note text;
begin
  if auth.uid() is null or has_role('owner','manager','seller','master') is not true then
    raise exception 'Нет доступа' using errcode='42501';
  end if;
  select * into r from repairs where id=p_id and can_work_at(point_id) for update;
  if not found then raise exception 'Нет доступа к заказу' using errcode='42501'; end if;
  select array_agg(distinct u order by u) into recipients from unnest(p_recipients) as t(u);
  if p_request is null or p_body is null or length(btrim(p_body)) not between 1 and 4000
     or recipients is null or cardinality(recipients)>50 then
    raise exception 'Проверьте комментарий и получателей' using errcode='23514';
  end if;
  -- Serialize retries for this order, including a lost response just before closure.
  select h.note,array_agg(m.recipient_id order by m.recipient_id) into old_note,previous
    from repair_mentions m join repair_history h on h.id=m.history_id
    where h.repair_id=p_id and h.staff_id=auth.uid() and m.request_id=p_request
    group by h.id;
  if found then
    if old_note=btrim(p_body) and previous=recipients then return; end if;
    raise exception 'Запрос уже обработан' using errcode='23505';
  end if;
  if r.status in ('done','cancel') and not has_role('owner','manager') then
    raise exception 'Ремонт закрыт' using errcode='42501';
  end if;
  if (select count(*) from staff s where s.id=any(recipients) and s.id<>auth.uid()
      and s.is_active and s.blocked_at is null
      and (s.role in ('owner','manager') or (s.role in ('master','seller') and s.point_id=r.point_id))
      and position('@'||lower(btrim(s.full_name)) in lower(p_body))>0)<>cardinality(recipients) then
    raise exception 'Проверьте доступ и имена упомянутых сотрудников' using errcode='23514';
  end if;
  insert into repair_history(repair_id,status,note,staff_id)
    values(r.id,r.status,btrim(p_body),auth.uid()) returning id into hid;
  insert into repair_mentions(history_id,recipient_id,request_id)
    select hid,u,p_request from unnest(recipients) as t(u);
end $$;

create function public.repair_mention_list()
returns table(id uuid,recipient_id uuid,repair_id uuid,history_id text,num text,author text,excerpt text,
              created_at timestamptz,read_at timestamptz,unread bigint)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.id,m.recipient_id,r.id,h.id::text,r.num::text,a.full_name,left(h.note,180),h.created_at,m.read_at,
         count(*) filter(where m.read_at is null) over ()
  from repair_mentions m join repair_history h on h.id=m.history_id
  join repairs r on r.id=h.repair_id join staff a on a.id=h.staff_id
  where m.recipient_id=auth.uid() and has_role('owner','manager','seller','master')
    and can_work_at(r.point_id) and exists(select from staff where id=auth.uid() and blocked_at is null)
  order by (m.read_at is null) desc,h.id desc limit 50
$$;

create function public.repair_mention_read(p_id uuid)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  update repair_mentions m set read_at=coalesce(m.read_at,now())
  from repair_history h join repairs r on r.id=h.repair_id
  where m.id=p_id and m.history_id=h.id and m.recipient_id=auth.uid()
    and has_role('owner','manager','seller','master') and can_work_at(r.point_id)
    and exists(select from staff where id=auth.uid() and blocked_at is null)
  returning r.id
$$;
revoke all on function public.repair_mention_add(uuid,uuid,text,uuid[]),public.repair_mention_list(),public.repair_mention_read(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.repair_mention_add(uuid,uuid,text,uuid[]),public.repair_mention_list(),public.repair_mention_read(uuid)
  to authenticated;
