-- fix(P0): add missing imei column to sales table
-- prod DB has a legacy trigger/function that references sales.imei directly;
-- the column was present in an older schema version but dropped while the
-- dependent object was not updated. This migration restores it as a nullable
-- text column so existing code on prod can proceed.
-- tradein_imei (the canonical column) is unchanged; imei is kept as a soft alias.

alter table public.sales add column if not exists imei text;
comment on column public.sales.imei is 'Legacy alias for trade-in IMEI; prefer tradein_imei for new code.';
