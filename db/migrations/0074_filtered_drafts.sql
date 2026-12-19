create or replace function public.delete_draft_docs(p_doc_ids uuid[])
returns int language plpgsql security invoker set search_path = public, pg_temp as $$
declare removed integer;
begin
  if not coalesce(public.has_role('owner','manager','storekeeper'),false) then
    raise exception 'Нет права удалять черновики' using errcode='42501';
  end if;
  -- Child rows belong to the deleted document only (ON DELETE CASCADE).
  delete from public.stock_docs d where d.id=any(p_doc_ids) and d.status='draft';
  get diagnostics removed = row_count;
  if removed is distinct from cardinality(p_doc_ids) then
    raise exception 'Список черновиков изменился. Обновите документы и проверьте выбор.' using errcode='P0222';
  end if;
  return removed;
end $$;
revoke execute on function public.delete_draft_docs(uuid[]) from public,anon;
grant execute on function public.delete_draft_docs(uuid[]) to authenticated;
