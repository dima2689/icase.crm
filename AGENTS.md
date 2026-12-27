# Архитектурный контракт iCase CRM (`AGENTS.md`)

Данный документ определяет обязательные инженерные правила разработки фронтенда iCase CRM (`React 18 + TypeScript + Mantine v7 + TanStack Query v5 + Supabase`). Все правила проверяются автоматически в `.githooks/pre-commit`, `npm run check:arch`, `npm run build` и `npm run verify`.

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

- **Anti-Corruption Layer API, Идемпотентность и Единый RBAC (`src/core/api/` и `src/core/rbac/permissions.ts`):**
  - ответы API для профиля сотрудника, склада, ремонтов, предзаказов и смен проходят через `normalizeApiUser`, `normalizeApiStockRow`, `normalizeApiRepair`, `normalizeApiPreorder`, `normalizeApiShift` (строковые цены приводятся к `number`, `null`-списки — к `[]`, snake_case — к каноническому camelCase);
  - базовый HTTP-клиент (`createTimedFetch`) синхронизирует `serverTimeOffset` по заголовку `Date` сервера, передаёт `X-Idempotency-Key` и применяет жёсткие таймауты (`12000 мс` на обычные запросы, `5000 мс` на стартовую проверку сессии `/auth/me`, `/auth/v1/user`, `/rpc/pos_startup_context`);
  - все варианты ролей владельца и администратора (`owner`, `владелец`, `admin`, `administrator`, `superadmin`, `director`, `is_owner`, `is_admin`, `is_superuser`) централизованно маппятся в полный доступ; в UI-компонентах используйте строго `usePermissions()` и `<RequirePermission>`, никогда не сравнивайте `user.role` напрямую.

- **Иерархия состояния, Печать, Изоляция зон и Защита старта (`src/core/boot/`, `useUrlEntityId`, `directPdfPrint`):**
  - открытые карточки сущностей (`?item=`, `?repair=`, `?preorder=`, `?client=`, `?shift=`) управляются через `useUrlEntityId` со строгой проверкой равенства параметра перед `setSearchParams`;
  - печать ценников, этикеток IMEI, чеков и актов A4 выполняется через единый контур `pdfme` / `directPdfPrint` (`src/services/printing/printEngine.ts` и `QuickPrintPreviewModal`) без открытия лишних пустых вкладок и с очисткой `URL.revokeObjectURL`;
  - все подключения `IndexedDB` устанавливают `db.onversionchange = () => db.close()`; стартовая гидратация ограничена сторожевым таймером `1500 мс`, фоновая запись снимка выполняется через `requestIdleCallback` не чаще 1 раза в `10 секунд`, при ожидании старта дольше `4 секунд` отображается кнопка «Восстановить запуск», а каждый раздел обёрнут в `ZoneErrorBoundary`.

- **Система Feature Flags и «Чёрный ящик» ошибок (`src/core/flags/` и `src/core/telemetry/`):**
  - **Обязательное правило для новых функций:** любые крупные, рискованные или экспериментальные изменения интерфейса/потоков должны оборачиваться в типизированный флаг `useFeatureFlag(flagName)` (`src/core/flags/featureFlags.ts` + вкладка «Настройки → Флаги и диагностика»), чтобы владелец мог отключить фичу в 1 клик без пересборки и отката релиза;
  - **Flight Recorder (`src/core/telemetry/flightRecorder.ts`):** перехватывает `window.onerror`, `unhandledrejection` и `ZoneErrorBoundary` в кольцевой буфер на 30 инцидентов (`createStorageSlot`) с автоматическим вырезанием любых JWT, паролей, ключей API и токенов Telegram. Никогда не логируйте и не отправляйте сырые токены или персональные секреты в диагностику.

## 2. Границы модулей и запрет циклов (`scripts/arch-guard.mjs`)

1. **Строгая изоляция доменных модулей (`no-cross-domain-import`):**
   - запрещены любые прямые перекрёстные импорты между разными модулями страниц (`src/pages/<moduleA>` ↔ `src/pages/<moduleB>`) и между разными модулями фич (`src/features/<moduleA>` ↔ `src/features/<moduleB>`), а также импорты страниц из фич (`src/features/<A>` → `src/pages/<B>`);
   - весь переиспользуемый между модулями код обязан размещаться строго в общих слоях: `src/core/`, `src/components/`, `src/hooks/`, `src/services/`, `src/utils/` или `src/types/`;
   - общие фундаментные слои (`src/core/`, `src/services/`, `src/hooks/`, `src/utils/`, `src/types/`) никогда не должны импортировать модули из `src/pages/` или `src/features/`.
2. **Запрет циклических импортов (`no-circular-runtime-import`):**
   - DFS-анализатор в `npm run check:arch` блокирует любые циклические runtime-зависимости (`A -> B -> ... -> A`) в `src/`.

## 3. Неприкосновенные бизнес- и проектные ограничения

1. **Бэкенд и схема БД неприкосновенны:** запрещено менять PostgreSQL-миграции, таблицы, триггеры, RLS и серверные RPC-контракты.
2. **Синхронизация фото с WordPress / WooCommerce — строго только для Б/У:** загрузка и привязка живых фотографий на сайт выполняется исключительно для Б/У устройств (`condition === 'used'`), никогда не перезаписывая студийные каталожные фото новых товаров.
3. **Запрет на упоминание рассрочки:** в ценниках, карточках Авито, чеках, шаблонах печати `pdfme` и текстах интерфейса запрещено выводить слово «рассрочка».
4. **Стартовый экран по умолчанию — `/pos`:** основным рабочим экраном при входе в CRM является раздел `Касса (POS)` (`/pos`).

## 4. Защитные гейты, тесты и запрет обхода `.githooks`

В репозитории активирован локальный Git-шлюз `.githooks/pre-commit` (`npm run prepare`), который перед каждым коммитом автоматически выполняет:
- `npm run check:arch` (архитектурный линтер, границы модулей и DFS-детектор циклов);
- `npx tsc --noEmit` (строгая проверка типов);
- `npx vitest run tests/contracts tests/smoke` (контрактные тесты на «золотых слепках» `tests/fixtures/golden-api/` и smoke-рендер всех 12 роутов под `owner` и `seller`).

**Категорически запрещено обходить Git-хуки флагом `--no-verify` (`git commit --no-verify`).** Если проверка упала — исправьте причину регрессии в коде. Перед финальной сдачей задачи обязателен успешный прогон полного конвейера верификации (код завершения `0`):

```bash
npm run verify
```
