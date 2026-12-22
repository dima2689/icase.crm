-- =============================================================================
-- iCase CRM — Безопасный аудит и транзакционная очистка тестовых точек и складов
-- Файл: scripts/cleanup-test-locations.sql
--
-- ВАЖНО:
-- 1. Схема базы данных НЕ изменяется (никаких DDL-миграций).
-- 2. Блок 2 выполняет строго READ-ONLY аудит (только SELECT).
-- 3. Блок 3 по умолчанию завершается командой ROLLBACK; (режим сухого прогона
--    --dry-run). Ни одна строка не будет физически удалена, пока владелец
--    самостоятельно не проверит вывод NOTICE и не заменит ROLLBACK; на COMMIT;.
-- =============================================================================


-- =============================================================================
-- БЛОК 1. ОБЯЗАТЕЛЬНЫЙ БЭКАП БАЗЫ ДАННЫХ ПЕРЕД ЧИСТКОЙ
-- =============================================================================
-- Перед выполнением Блока 3 с COMMIT обязательно снимите полный дамп PostgreSQL
-- на сервере (в custom-формате со сжатием) и проверьте читаемость архива:
--
--   BACKUP_FILE="/root/icase-pre-cleanup-$(date +%Y%m%d-%H%M%S).dump"
--   pg_dump -Fc --no-acl --no-owner -d "$DATABASE_URL" -f "$BACKUP_FILE"
--   pg_restore --list "$BACKUP_FILE" | head -n 30
--
-- (Для локального Docker/Supabase контейнера postgres на VDS):
--   docker exec -t supabase-db pg_dump -Fc -U postgres -d postgres \
--     > "/root/icase-pre-cleanup-$(date +%Y%m%d-%H%M%S).dump"
-- =============================================================================


-- =============================================================================
-- БЛОК 2. READ-ONLY АУДИТ ВСЕХ ТОЧЕК И СКЛАДОВ (БЕЗОПАСНЫЙ SELECT)
-- =============================================================================
-- Запустите этот запрос первым, чтобы увидеть точные UUID всех точек (public.points),
-- привязанных к ним складов (public.warehouses) и количество связанных записей
-- во всех дочерних таблицах CRM.

WITH point_warehouses AS (
  SELECT
    p.id AS point_id,
    ARRAY_REMOVE(
      ARRAY(
        SELECT DISTINCT w_id
        FROM UNNEST(
          ARRAY[p.cash_wh, p.service_wh]
          || COALESCE(
               ARRAY(SELECT w.id FROM public.warehouses w WHERE w.point_id = p.id),
               '{}'::uuid[]
             )
        ) AS w_id
        WHERE w_id IS NOT NULL
      ),
      NULL
    ) AS wh_ids
  FROM public.points p
)
SELECT
  p.id                                                  AS point_id,
  p.name                                                AS point_name,
  p.is_active                                           AS is_active,
  p.single_shop                                         AS single_shop,
  COALESCE(CARDINALITY(pw.wh_ids), 0)                   AS warehouses_count,
  -- Остатки и серийные устройства на складах точки
  (SELECT COALESCE(SUM(st.qty), 0)
     FROM public.stock st
    WHERE st.warehouse_id = ANY(pw.wh_ids))             AS stock_total_qty,
  (SELECT COUNT(*)
     FROM public.units u
    WHERE u.warehouse_id = ANY(pw.wh_ids))              AS units_on_wh_count,
  -- Складские документы и движения
  (SELECT COUNT(*)
     FROM public.stock_docs sd
    WHERE sd.wh_from = ANY(pw.wh_ids)
       OR sd.wh_to   = ANY(pw.wh_ids))                  AS stock_docs_count,
  (SELECT COUNT(*)
     FROM public.stock_movements sm
    WHERE sm.warehouse_id = ANY(pw.wh_ids))             AS stock_movements_count,
  -- Кассовые смены, операции, чеки и возвраты
  (SELECT COUNT(*)
     FROM public.shifts sh
    WHERE sh.point_id = p.id)                           AS shifts_count,
  (SELECT COUNT(*)
     FROM public.cash_ops co
    WHERE co.point_id = p.id)                           AS cash_ops_count,
  (SELECT COUNT(*)
     FROM public.sales s
    WHERE s.point_id = p.id
       OR s.warehouse_id = ANY(pw.wh_ids))              AS sales_count,
  (SELECT COUNT(*)
     FROM public.returns rt
     LEFT JOIN public.sales sl ON sl.id = rt.sale_id
    WHERE rt.warehouse_id = ANY(pw.wh_ids)
       OR sl.point_id = p.id)                           AS returns_count,
  -- Сервисный центр (ремонты и запчасти)
  (SELECT COUNT(*)
     FROM public.repairs r
    WHERE r.point_id = p.id)                            AS repairs_count,
  (SELECT COUNT(*)
     FROM public.repair_parts rp
    WHERE rp.warehouse_id = ANY(pw.wh_ids))             AS repair_parts_count,
  -- Предзаказы, заказы/заявки сайта, скупка, перемещения, сотрудники
  (SELECT COUNT(*)
     FROM public.preorders po
    WHERE po.point_id = p.id)                           AS preorders_count,
  (SELECT COUNT(*)
     FROM public.site_orders so
    WHERE so.point_id = p.id)                           AS site_orders_count,
  (SELECT COUNT(*)
     FROM public.buy_deals bd
    WHERE bd.point_id = p.id)                           AS buy_deals_count,
  (SELECT COUNT(*)
     FROM public.store_shipments ss
    WHERE ss.src = ANY(pw.wh_ids)
       OR ss.dst = ANY(pw.wh_ids))                      AS shipments_count,
  (SELECT COUNT(*)
     FROM public.staff stf
    WHERE stf.point_id = p.id)                          AS assigned_staff_count,
  CASE
    WHEN p.single_shop THEN 'ЗАЩИЩЕНА (single_shop = true)'
    WHEN (SELECT COALESCE(SUM(st.qty), 0) FROM public.stock st WHERE st.warehouse_id = ANY(pw.wh_ids)) = 0
     AND (SELECT COUNT(*) FROM public.sales s WHERE s.point_id = p.id OR s.warehouse_id = ANY(pw.wh_ids)) = 0
     AND (SELECT COUNT(*) FROM public.repairs r WHERE r.point_id = p.id) = 0
    THEN 'ПУСТАЯ / БЕЗОПАСНА К УДАЛЕНИЮ'
    ELSE 'ЕСТЬ СВЯЗАННЫЕ ОПЕРАЦИИ — ПРОВЕРИТЬ ПЕРЕД ЧИСТКОЙ'
  END                                                   AS audit_verdict
FROM public.points p
JOIN point_warehouses pw ON pw.point_id = p.id
ORDER BY p.is_active DESC, p.sort ASC, p.created_at ASC;

-- Дополнительный READ-ONLY аудит «осиротевших» складов без привязки к точке (point_id IS NULL):
SELECT
  w.id                                                  AS warehouse_id,
  w.name                                                AS warehouse_name,
  w.kind                                                AS kind,
  w.is_active                                           AS is_active,
  EXISTS (
    SELECT 1 FROM public.settings st
     WHERE w.id = ANY(st.site_warehouses) OR st.site_reserve_wh = w.id
  )                                                     AS used_by_site_settings,
  (SELECT COALESCE(SUM(qty), 0) FROM public.stock s WHERE s.warehouse_id = w.id) AS stock_qty,
  (SELECT COUNT(*) FROM public.units u WHERE u.warehouse_id = w.id)              AS units_count,
  (SELECT COUNT(*) FROM public.sales sl WHERE sl.warehouse_id = w.id)            AS sales_count,
  (SELECT COUNT(*) FROM public.stock_docs d WHERE d.wh_from = w.id OR d.wh_to = w.id) AS docs_count
FROM public.warehouses w
WHERE w.point_id IS NULL
ORDER BY w.is_active DESC, w.name ASC;


-- =============================================================================
-- БЛОК 3. ТРАНЗАКЦИОННАЯ ЧИСТКА ТЕСТОВОЙ ТОЧКИ (DRY-RUN / ROLLBACK ПО УМОЛЧАНИЮ)
-- =============================================================================
-- ИНСТРУКЦИЯ ПО БЕЗОПАСНОМУ ЗАПУСКУ:
-- 1. Скопируйте точный UUID тестовой точки из результата Блока 2 (или из вкладки
--    «Настройки → Точки и склады») и вставьте его в константу TARGET_LOCATION_ID ниже.
-- 2. Выполните скрипт КАК ЕСТЬ (с ROLLBACK; в конце) — PostgreSQL проверит все
--    внешние ключи (Foreign Keys), выведет подробный отчёт NOTICE о количестве
--    удаляемых тестовых строк и полностью откатит транзакцию без изменений в БД.
-- 3. Только убедившись в корректности отчёта и наличии свежего дампа из Блока 1,
--    замените финальную строку ROLLBACK; на COMMIT;.

BEGIN;

DO $$
DECLARE
  -- >>> УКАЖИТЕ UUID УДАЛЯЕМОЙ ТЕСТОВОЙ ТОЧКИ ВМЕСТО НУЛЕВОГО UUID <<<
  TARGET_LOCATION_ID CONSTANT uuid := '00000000-0000-0000-0000-000000000000';

  v_point_name       text;
  v_single_shop      boolean;
  v_other_active_cnt integer;
  v_wh_ids           uuid[];
  v_sale_ids         uuid[];
  v_repair_ids       uuid[];
  v_doc_ids          uuid[];
  v_cnt              integer;
BEGIN
  -- 1. Защита от случайного запуска без указания конкретного UUID
  IF TARGET_LOCATION_ID = '00000000-0000-0000-0000-000000000000'::uuid THEN
    RAISE NOTICE 'DRY-RUN ПРОПУЩЕН: укажите реальный UUID тестовой точки в TARGET_LOCATION_ID.';
    RETURN;
  END IF;

  SELECT p.name, COALESCE(p.single_shop, false)
    INTO v_point_name, v_single_shop
    FROM public.points p
   WHERE p.id = TARGET_LOCATION_ID
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Точка с ID % не найдена в public.points', TARGET_LOCATION_ID;
  END IF;

  IF v_single_shop THEN
    RAISE EXCEPTION 'ОСТАНОВКА: точка «%» защищена флагом single_shop = true. Удаление запрещено.', v_point_name;
  END IF;

  SELECT COUNT(*)
    INTO v_other_active_cnt
    FROM public.points p
   WHERE p.id <> TARGET_LOCATION_ID
     AND p.is_active = true;

  IF v_other_active_cnt < 1 THEN
    RAISE EXCEPTION 'ОСТАНОВКА: нельзя удалить единственную активную торговую точку «%».', v_point_name;
  END IF;

  -- Собираем все склады, привязанные к удаляемой тестовой точке
  SELECT COALESCE(ARRAY_AGG(DISTINCT w_id), '{}'::uuid[])
    INTO v_wh_ids
    FROM (
      SELECT cash_wh AS w_id FROM public.points WHERE id = TARGET_LOCATION_ID AND cash_wh IS NOT NULL
      UNION
      SELECT service_wh AS w_id FROM public.points WHERE id = TARGET_LOCATION_ID AND service_wh IS NOT NULL
      UNION
      SELECT id AS w_id FROM public.warehouses WHERE point_id = TARGET_LOCATION_ID
    ) sub;

  -- Защита склада резерва интернет-магазина (settings.site_reserve_wh)
  IF EXISTS (
    SELECT 1 FROM public.settings st
     WHERE st.site_reserve_wh = ANY(v_wh_ids)
  ) THEN
    RAISE EXCEPTION 'ОСТАНОВКА: один из складов точки используется как site_reserve_wh сайта. Сначала измените склад резерва в настройках сайта.';
  END IF;

  RAISE NOTICE '=== Начинаем транзакционную очистку тестовой точки «%» (%) ===', v_point_name, TARGET_LOCATION_ID;
  RAISE NOTICE 'Связанные склады точки: %', v_wh_ids;

  -- 2. Отвязываем сотрудников и клиентов (НЕ удаляя сами учётные записи сотрудников и базу клиентов!)
  UPDATE public.staff SET point_id = NULL WHERE point_id = TARGET_LOCATION_ID;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RAISE NOTICE 'Отвязано сотрудников (staff.point_id -> NULL): %', v_cnt;

  UPDATE public.customers SET point_id = NULL WHERE point_id = TARGET_LOCATION_ID;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RAISE NOTICE 'Отвязано карточек клиентов (customers.point_id -> NULL): %', v_cnt;

  -- Убираем склады тестовой точки из массива витрины settings.site_warehouses
  UPDATE public.settings
     SET site_warehouses = ARRAY(
           SELECT x FROM UNNEST(COALESCE(site_warehouses, '{}'::uuid[])) AS x
            WHERE NOT (x = ANY(v_wh_ids))
         )
   WHERE site_warehouses && v_wh_ids;

  -- 3. Сервисный центр: дочерние таблицы ремонтов -> сами тестовые ремонты
  SELECT COALESCE(ARRAY_AGG(r.id), '{}'::uuid[])
    INTO v_repair_ids
    FROM public.repairs r
   WHERE r.point_id = TARGET_LOCATION_ID;

  IF CARDINALITY(v_repair_ids) > 0 OR CARDINALITY(v_wh_ids) > 0 THEN
    UPDATE public.site_inquiries
       SET repair_id = NULL
     WHERE repair_id = ANY(v_repair_ids);

    DELETE FROM public.repair_payment_requests WHERE repair_id = ANY(v_repair_ids);
    DELETE FROM public.repair_install_requests WHERE repair_id = ANY(v_repair_ids);
    DELETE FROM public.repair_part_deliveries
     WHERE request_id IN (SELECT id FROM public.repair_part_requests WHERE repair_id = ANY(v_repair_ids));
    DELETE FROM public.repair_part_requests    WHERE repair_id = ANY(v_repair_ids);
    DELETE FROM public.repair_parts
     WHERE repair_id = ANY(v_repair_ids) OR warehouse_id = ANY(v_wh_ids);
    DELETE FROM public.repair_services         WHERE repair_id = ANY(v_repair_ids);
    DELETE FROM public.repair_photos           WHERE repair_id = ANY(v_repair_ids);
    DELETE FROM public.repair_private_comments WHERE repair_id = ANY(v_repair_ids);
    DELETE FROM public.repair_mentions         WHERE repair_id = ANY(v_repair_ids);
    DELETE FROM public.repair_history          WHERE repair_id = ANY(v_repair_ids);

    DELETE FROM public.repairs WHERE id = ANY(v_repair_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Удалено тестовых заказов на ремонт (repairs): %', v_cnt;
  END IF;

  -- 4. Продажи, возвраты, платежи, бонусные операции и POS-запросы идемпотентности
  SELECT COALESCE(ARRAY_AGG(s.id), '{}'::uuid[])
    INTO v_sale_ids
    FROM public.sales s
   WHERE s.point_id = TARGET_LOCATION_ID
      OR s.warehouse_id = ANY(v_wh_ids);

  DELETE FROM public.pos_receipt_requests
   WHERE point_id = TARGET_LOCATION_ID
      OR sale_id = ANY(v_sale_ids)
      OR shift_id IN (SELECT id FROM public.shifts WHERE point_id = TARGET_LOCATION_ID);

  DELETE FROM public.pos_register_requests
   WHERE point_id = TARGET_LOCATION_ID;

  IF CARDINALITY(v_sale_ids) > 0 OR CARDINALITY(v_wh_ids) > 0 THEN
    DELETE FROM public.return_items
     WHERE return_id IN (
       SELECT id FROM public.returns
        WHERE sale_id = ANY(v_sale_ids)
           OR warehouse_id = ANY(v_wh_ids)
           OR shift_id IN (SELECT id FROM public.shifts WHERE point_id = TARGET_LOCATION_ID)
     );

    DELETE FROM public.returns
     WHERE sale_id = ANY(v_sale_ids)
        OR warehouse_id = ANY(v_wh_ids)
        OR shift_id IN (SELECT id FROM public.shifts WHERE point_id = TARGET_LOCATION_ID);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Удалено тестовых возвратов (returns): %', v_cnt;

    UPDATE public.site_orders SET sale_id = NULL WHERE sale_id = ANY(v_sale_ids);
    DELETE FROM public.bonus_ops WHERE sale_id = ANY(v_sale_ids);
    DELETE FROM public.sale_payments WHERE sale_id = ANY(v_sale_ids);

    -- Отвязываем серийные экземпляры от удаляемых строк тестовых чеков
    UPDATE public.units
       SET sale_item_id = NULL
     WHERE sale_item_id IN (SELECT id FROM public.sale_items WHERE sale_id = ANY(v_sale_ids));

    DELETE FROM public.sale_items WHERE sale_id = ANY(v_sale_ids);
    DELETE FROM public.sales WHERE id = ANY(v_sale_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Удалено тестовых чеков продаж (sales): %', v_cnt;
  END IF;

  -- 5. Кассовые операции, смены и финансовые счета точки
  DELETE FROM public.cash_ops
   WHERE point_id = TARGET_LOCATION_ID
      OR shift_id IN (SELECT id FROM public.shifts WHERE point_id = TARGET_LOCATION_ID);
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RAISE NOTICE 'Удалено кассовых операций (cash_ops): %', v_cnt;

  DELETE FROM public.shifts WHERE point_id = TARGET_LOCATION_ID;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RAISE NOTICE 'Удалено кассовых смен (shifts): %', v_cnt;

  DELETE FROM public.fin_op_requests
   WHERE op_id IN (
     SELECT id FROM public.fin_ops
      WHERE point_id = TARGET_LOCATION_ID
         OR account_id IN (SELECT id FROM public.fin_accounts WHERE point_id = TARGET_LOCATION_ID)
   );

  DELETE FROM public.fin_ops
   WHERE point_id = TARGET_LOCATION_ID
      OR account_id IN (SELECT id FROM public.fin_accounts WHERE point_id = TARGET_LOCATION_ID);

  DELETE FROM public.fin_accounts WHERE point_id = TARGET_LOCATION_ID;

  -- 6. Предзаказы, заказы/заявки с сайта, скупка, Эвотор, лист ожидания и задачи
  UPDATE public.site_inquiries
     SET preorder_id = NULL
   WHERE preorder_id IN (SELECT id FROM public.preorders WHERE point_id = TARGET_LOCATION_ID);

  DELETE FROM public.site_inquiries WHERE point_id = TARGET_LOCATION_ID;
  DELETE FROM public.site_orders    WHERE point_id = TARGET_LOCATION_ID;
  DELETE FROM public.preorders      WHERE point_id = TARGET_LOCATION_ID;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RAISE NOTICE 'Удалено тестовых предзаказов (preorders): %', v_cnt;

  DELETE FROM public.buy_deals       WHERE point_id = TARGET_LOCATION_ID;
  DELETE FROM public.evotor_receipts WHERE point_id = TARGET_LOCATION_ID;
  DELETE FROM public.waitlist        WHERE point_id = TARGET_LOCATION_ID;
  DELETE FROM public.lost_demand     WHERE point_id = TARGET_LOCATION_ID;
  DELETE FROM public.tasks           WHERE point_id = TARGET_LOCATION_ID;

  -- 7. Межскладские отгрузки, заказы поставщикам, складские документы, серийники и остатки
  IF CARDINALITY(v_wh_ids) > 0 THEN
    DELETE FROM public.shipment_lines
     WHERE shipment IN (
       SELECT id FROM public.store_shipments
        WHERE src = ANY(v_wh_ids) OR dst = ANY(v_wh_ids)
     );
    DELETE FROM public.store_shipments
     WHERE src = ANY(v_wh_ids) OR dst = ANY(v_wh_ids);

    DELETE FROM public.purchase_order_lines
     WHERE po_id IN (SELECT id FROM public.purchase_orders WHERE wh_id = ANY(v_wh_ids));
    DELETE FROM public.purchase_orders WHERE wh_id = ANY(v_wh_ids);

    SELECT COALESCE(ARRAY_AGG(d.id), '{}'::uuid[])
      INTO v_doc_ids
      FROM public.stock_docs d
     WHERE d.wh_from = ANY(v_wh_ids) OR d.wh_to = ANY(v_wh_ids);

    IF CARDINALITY(v_doc_ids) > 0 THEN
      DELETE FROM public.repair_part_deliveries WHERE doc_id = ANY(v_doc_ids);
      DELETE FROM public.service_receipt_costs  WHERE doc_id = ANY(v_doc_ids);
      DELETE FROM public.stock_doc_photos       WHERE doc_id = ANY(v_doc_ids);
      DELETE FROM public.stock_doc_lines        WHERE doc_id = ANY(v_doc_ids);
      DELETE FROM public.stock_docs             WHERE id = ANY(v_doc_ids);
      GET DIAGNOSTICS v_cnt = ROW_COUNT;
      RAISE NOTICE 'Удалено складских документов (stock_docs): %', v_cnt;
    END IF;

    DELETE FROM public.unit_costs
     WHERE warehouse_id = ANY(v_wh_ids)
        OR unit_id IN (SELECT id FROM public.units WHERE warehouse_id = ANY(v_wh_ids));

    DELETE FROM public.units WHERE warehouse_id = ANY(v_wh_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Удалено тестовых серийных единиц со складов точки (units): %', v_cnt;

    -- При очистке тестовых движений и остатков временно отключаем только пользовательские
    -- бизнес-триггеры на таблицах склада/точки (системные FK-триггеры PostgreSQL остаются активны!)
    ALTER TABLE public.stock_movements DISABLE TRIGGER USER;
    ALTER TABLE public.stock           DISABLE TRIGGER USER;
    ALTER TABLE public.points          DISABLE TRIGGER USER;
    ALTER TABLE public.warehouses      DISABLE TRIGGER USER;

    DELETE FROM public.stock_movements WHERE warehouse_id = ANY(v_wh_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Удалено движений по тестовым складам (stock_movements): %', v_cnt;

    DELETE FROM public.stock WHERE warehouse_id = ANY(v_wh_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Удалено строк остатков по тестовым складам (stock): %', v_cnt;

    -- Разрываем циклическую FK-связь points(cash_wh, service_wh) <-> warehouses(point_id)
    UPDATE public.points
       SET cash_wh = NULL,
           service_wh = NULL
     WHERE id = TARGET_LOCATION_ID;

    DELETE FROM public.warehouses WHERE id = ANY(v_wh_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Удалено складов точки (warehouses): %', v_cnt;

    DELETE FROM public.points WHERE id = TARGET_LOCATION_ID;
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Удалена тестовая точка «%» (points): %', v_point_name, v_cnt;

    ALTER TABLE public.warehouses      ENABLE TRIGGER USER;
    ALTER TABLE public.points          ENABLE TRIGGER USER;
    ALTER TABLE public.stock           ENABLE TRIGGER USER;
    ALTER TABLE public.stock_movements ENABLE TRIGGER USER;
  ELSE
    ALTER TABLE public.points DISABLE TRIGGER USER;
    DELETE FROM public.points WHERE id = TARGET_LOCATION_ID;
    ALTER TABLE public.points ENABLE TRIGGER USER;
    RAISE NOTICE 'Удалена тестовая точка «%» без привязанных складов.', v_point_name;
  END IF;

  INSERT INTO public.audit_log(staff_id, action, ref, details)
  VALUES (
    NULL,
    'Удалена тестовая торговая точка (cleanup-test-locations.sql)',
    v_point_name,
    TARGET_LOCATION_ID::text
  );

  RAISE NOTICE '=== Проверка целостности FK завершена успешно для точки «%» ===', v_point_name;
END $$;

-- ПО УМОЛЧАНИЮ ВЫПОЛНЯЕТСЯ БЕЗОПАСНЫЙ ОТКАТ ТРАНЗАКЦИИ (DRY-RUN)!
-- Замените ROLLBACK; на COMMIT; ТОЛЬКО после создания pg_dump и проверки всех строк NOTICE выше.
ROLLBACK;
