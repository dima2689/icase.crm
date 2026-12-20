-- Old clients and intake lines have no request key. Preserve their existing behaviour.
alter table public.repair_services add column if not exists request_id uuid;
create unique index if not exists repair_services_once
  on public.repair_services(repair_id,request_id) where request_id is not null;
