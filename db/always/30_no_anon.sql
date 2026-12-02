-- Повторяемый файл: у анонима (ключ anon без входа) нет прямого доступа к данным в схеме public.
-- Сайт и интеграции ходят через edge-функции с service_role. Защищает от прав «по умолчанию»
-- у новых объектов (миграции, восстановление из копии).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon;

-- В новом учёте клиент может согласовать смету по одноразовой ссылке.
-- Функция требует случайный токен, проверяет срок и блокирует повтор.
do $estimate$
begin
  if to_regprocedure('public.icase_estimate_accept(text)') is not null then
    grant execute on function public.icase_estimate_accept(text) to anon;
  end if;
end
$estimate$;
