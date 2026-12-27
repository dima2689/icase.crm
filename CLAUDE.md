# Архитектурный контракт iCase CRM (`AGENTS.md`)

Данный документ определяет обязательные инженерные правила разработки фронтенда iCase CRM (`React 18 + TypeScript + Mantine v7 + TanStack Query v5 + Supabase`). Все правила проверяются автоматически при каждом запуске `npm run check:arch`, `npm run build` и `npm run verify`.

## 1. Архитектурный каркас (`src/core/`)

Весь инфраструктурный код централизован в `src/core/` и разделён на изолированные слои:

- **Версионированное хранилище (`src/core/storage/createStorageSlot.ts` и `src/hooks/usePersistedState.ts`):**
  - для любого персистентного состояния в `localStorage` / `sessionStorage` используйте `createStorageSlot` (или `usePersistedState` поверх него) с номером версии `version` и валидацией через `zod` (`schema.safeParse()`);
  - при чтении повреждённого JSON или устаревшей схемы слот вызывает `migrate(oldData, oldVersion)` либо безопасно возвращает `fallback` и перезаписывает чистый стейт без падения интерфейса;
  - запись выполняется только при изменении сериализованной строки (`lastSerialized`) и защищена от `QuotaExceededError` (автоочистка временных ключей `crm_scroll_*` и UI-кэшей с полной сохранностью `crm_offline_outbox_v1`);
  - синхронизация между вкладками использует уникальный `TAB_ID` и флаг `isExternalUpdate`, исключая пинг-понг циклы ререндеров; `defaultValue` в `usePersistedState` хранится строго в `useRef` вне зависимостей `useEffect`.

- **Безопасные базовые UI-примитивы (`src/core/ui/` и `src/core/format/`):**
  - **`SafeSelect` и `SafeMultiSelect`:** используйте вместо сырых Mantine `Select` / `MultiSelect` для любых справочников с динамическими данными — они принимают `number | string | null | undefined`, приводят `value` и `data[].value` к `String(...)`, отфильтровывают пустые значения и удаляют дубликаты `value`;
  - **`SafeNumberInput` и `MoneyInput`:** используйте для цен, скидок, сумм оплаты и количеств — они гарантированно возвращают конечное число (`number`, без `NaN` и без отрицательных значений при `min >= 0`) и корректно обрабатывают очистку поля при вводе;
  - **`SafeModal` и `SafeDrawer`:** используйте для модальных форм и боковых карточек — они по умолчанию фиксируют `closeOnClickOutside={false}`, включают `fullScreen={isMobile}`, поддерживают прокручиваемое тело с закреплённым футером и изолируют рендер внутри `CrmErrorBoundary`;
  - **`formatMoney`, `formatDate`, `formatDateTime`, `formatPercent` (`src/core/format/`):** на любых пустых или некорректных данных (`undefined`, `null`, `NaN`, `""`, битая дата) возвращают `'—'` вместо `NaN ₽`, `undefined` или `Invalid Date`.

- **Anti-Corruption Layer API и Единый RBAC (`src/core/api/` и `src/core/rbac/permissions.ts`):**
  - ответы API для профиля сотрудника, склада, ремонтов, предзаказов и смен проходят через `normalizeApiUser`, `normalizeApiStockRow`, `normalizeApiRepair`, `normalizeApiPreorder`, `normalizeApiShift` (строковые цены приводятся к `number`, `null`-списки — к `[]`);
  - базовый HTTP-клиент (`createTimedFetch`) синхронизирует `serverTimeOffset` по заголовку `Date` сервера и применяет жёсткие таймауты (`12000 мс` на обычные запросы, `5000 мс` на стартовую проверку сессии `/auth/me`, `/auth/v1/user`, `/rpc/pos_startup_context`);
  - все варианты ролей владельца и администратора (`owner`, `владелец`, `admin`, `administrator`, `superadmin`, `director`, `is_owner`, `is_admin`, `is_superuser`) централизованно маппятся в полный доступ; в UI-компонентах используйте строго `usePermissions()` и `<RequirePermission>`, никогда не сравнивайте `user.role` напрямую.

- **Иерархия состояния, Печать, Изоляция зон и Защита старта (`src/core/boot/`, `useUrlEntityId`, `directPdfPrint`):**
  - открытые карточки сущностей (`?item=`, `?repair=`, `?preorder=`, `?client=`, `?shift=`) управляются через `useUrlEntityId` со строгой проверкой равенства параметра перед `setSearchParams`;
  - печать ценников, этикеток IMEI, чеков и актов A4 выполняется через единый контур `pdfme` / `directPdfPrint` (`src/features/printing/printEngine.ts` и `QuickPrintPreviewModal`) без открытия лишних пустых вкладок и с очисткой `URL.revokeObjectURL`;
  - мутации `offlineOutbox` передают `X-Idempotency-Key` (UUID), ставятся на паузу `paused_auth` при `401/403` до повторного входа и никогда не удаляются при сбросе временного кэша;
  - все подключения `IndexedDB` устанавливают `db.onversionchange = () => db.close()`; стартовая гидратация ограничена сторожевым таймером `1500 мс`, фоновая запись снимка выполняется через `requestIdleCallback` (с fallback на `setTimeout`) не чаще 1 раза в `10 секунд`, при ожидании старта дольше `4 секунд` отображается кнопка «Восстановить запуск», а каждый раздел обёрнут в `ZoneErrorBoundary`.

## 2. Неприкосновенные бизнес- и проектные ограничения

1. **Бэкенд и схема БД неприкосновенны:** запрещено менять PostgreSQL-миграции, таблицы, триггеры, RLS и серверные RPC-контракты.
2. **Синхронизация фото с WordPress / WooCommerce — строго только для Б/У:** загрузка и привязка живых фотографий на сайт выполняется исключительно для Б/У устройств (`condition === 'used'`), никогда не перезаписывая студийные каталожные фото новых товаров.
3. **Запрет на упоминание рассрочки:** в ценниках, карточках Авито, чеках, шаблонах печати `pdfme` и текстах интерфейса запрещено выводить слово «рассрочка».
4. **Стартовый экран по умолчанию — `/pos`:** основным рабочим экраном при входе в CRM является раздел `Касса (POS)` (`/pos`).

## 3. Автоматические проверки (`npm run check:arch` и `npm run verify`)

Архитектурный линтер `scripts/arch-guard.mjs` (`npm run check:arch`) блокирует сборку при обнаружении в `src/`:
- прямых проверок `.role ===` / `.role !==` в `src/pages/`, `src/features/`, `src/components/` в обход `usePermissions()`;
- переходов внутри SPA через `window.location.href = ...`;
- создания `new AudioContext` / `webkitAudioContext` вне единого синглтона `src/utils/scannerAudio.ts`;
- директив `@ts-ignore` / `@ts-expect-error` и отладочных `console.log(...)`;
- вызовов `indexedDB.open(...)` без обработчика `onversionchange`.

Перед каждым коммитом обязателен успешный прогон полного конвейера верификации (код завершения `0`):

```bash
npm run verify
```

Команда последовательно выполняет `npm run check:arch && tsc --noEmit && vitest run && vite build`.
