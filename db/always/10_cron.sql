-- Повторяемый файл: выполняется при каждой выкладке и после восстановления из бэкапа.
-- Расписания фоновых задач; адрес функций берётся из Vault (icase_functions_url).
select cron.unschedule('icase-site-sync') where exists (select 1 from cron.job where jobname = 'icase-site-sync');
select cron.schedule('icase-site-sync', '*/2 * * * *', $cron$
  select net.http_post(
    url := public.icase_functions_url() || '/site-sync',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-token',(select decrypted_secret from vault.decrypted_secrets where name = 'icase_site_cron_token')),
    body := '{}'::jsonb)
  where (select site_sync from public.settings where id = 1)
    and exists (select 1 from public.integration_jobs where target = 'woocommerce' and status = 'pending');
$cron$);

select cron.unschedule('icase-evotor-pull') where exists (select 1 from cron.job where jobname = 'icase-evotor-pull');
select cron.schedule('icase-evotor-pull', '*/10 * * * *', $cron$
  select net.http_post(
    url := public.icase_functions_url() || '/evotor',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-token',(select decrypted_secret from vault.decrypted_secrets where name = 'icase_site_cron_token')),
    body := '{"action":"pull"}'::jsonb)
  where exists (select 1 from vault.secrets where name = 'icase_evotor_token')
    and exists (select 1 from public.points where evotor_store_id is not null);
$cron$);

-- Расписание нового учёта восстанавливается вместе со штатными задачами CRM.
do $restore_workflow_job$
begin
  if to_regprocedure('icase_next.wf_tick()') is not null then
    perform cron.schedule('icase-workflow-maintenance','*/5 * * * *','select icase_next.wf_tick()');
  end if;
end
$restore_workflow_job$;

-- Только для установленного нового учёта и настроенного закрытого канала.
DO $z_scheduler$
BEGIN
  IF to_regprocedure('public.bot_workflow_z_claim()') IS NOT NULL THEN
    PERFORM cron.schedule('icase-workflow-z-send','*/5 * * * *',$z_job$
      SELECT net.http_post(
        url := public.icase_functions_url() || '/workflow-z-send',
        headers := jsonb_build_object('Content-Type','application/json',
          'x-cron-token',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='icase_site_cron_token')),
        body := '{}'::jsonb,
        timeout_milliseconds := 40000)
      WHERE (SELECT count(DISTINCT name) FROM vault.secrets
        WHERE name IN ('icase_z_telegram_token','icase_z_telegram_chat_id','icase_site_cron_token'))=3;
    $z_job$);
  END IF;
END
$z_scheduler$;

-- The approval bot is separate from the store's existing Telegram bot.
DO $approval_scheduler$
BEGIN
  IF to_regprocedure('public.bot_workflow_approval_claim()') IS NOT NULL THEN
    PERFORM cron.schedule('icase-telegram-approval-notify','* * * * *',$notify$
      SELECT net.http_post(
        url := public.icase_functions_url() || '/workflow-telegram-approval/dispatch',
        headers := jsonb_build_object('Content-Type','application/json',
          'x-cron-token',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='icase_site_cron_token')),
        body := '{}'::jsonb, timeout_milliseconds := 40000)
      WHERE (SELECT count(DISTINCT name) FROM vault.secrets WHERE name IN (
        'icase_site_cron_token','icase_telegram_approval_bot_token','icase_telegram_approval_webhook_secret'))=3;
    $notify$);
  END IF;
END
$approval_scheduler$;
select cron.unschedule('icase-market-refresh') where exists (select 1 from cron.job where jobname = 'icase-market-refresh');
select cron.schedule('icase-market-refresh', '* * * * *', $cron$
  select net.http_post(
    url := public.icase_functions_url() || '/market-refresh',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-token',(select decrypted_secret from vault.decrypted_secrets where name = 'icase_site_cron_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000)
  where (select started_at is null or started_at <= now() - interval '1 hour'
    from public.market_collector_state where singleton)
    and exists (select 1 from public.icase_migrations
      where name='0013_standalone_market_collector' and applied_at < now() - interval '2 minutes');
$cron$);
