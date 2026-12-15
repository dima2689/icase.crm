-- 0042: таблица фото приёмки и права Storage для бакета doc-photos.
create table if not exists stock_doc_photos (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references stock_docs(id) on delete cascade,
  path text not null,
  created_by uuid references staff(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists stock_doc_photos_doc_id_fk on stock_doc_photos(doc_id);
alter table stock_doc_photos enable row level security;
drop policy if exists sdp_read on stock_doc_photos;
create policy sdp_read on stock_doc_photos for select using ((select is_staff()));
drop policy if exists sdp_ins on stock_doc_photos;
create policy sdp_ins on stock_doc_photos for insert with check (
  (select has_role('owner','manager','storekeeper','seller')) and created_by = (select auth.uid())
);
drop policy if exists sdp_del on stock_doc_photos;
create policy sdp_del on stock_doc_photos for delete using (
  (select has_role('owner','manager'))
  or (created_by = (select auth.uid()) and created_at > now() - interval '1 day')
);
insert into icase_migrations(name) values ('0042_receive_photos');
