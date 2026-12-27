# Инструкции для ИИ-архитектора (`CLAUDE.md`)

Перед внесением любых изменений в репозиторий обязательно ознакомьтесь с полным архитектурным контрактом в [`AGENTS.md`](./AGENTS.md) и соблюдайте следующие инварианты:

1. **Бэкенд и схема PostgreSQL (`db/migrations/*.sql`, `db/tests/fingerprint.prod.md5`) неприкосновенны**, если задача явно не требует серверной миграции БД.
2. **Используйте базовые примитивы `src/core/`**:
   - для хранения пользовательских настроек и фильтров в `localStorage` — `createStorageSlot` (`src/core/storage/createStorageSlot.ts`) или `usePersistedState`;
   - для селектов, денежных/числовых полей и модальных форм — `SafeSelect`, `SafeMultiSelect`, `SafeNumberInput`, `MoneyInput`, `SafeModal`, `SafeDrawer` из `src/core/ui`;
   - для вывода сумм, дат и процентов — `formatMoney`, `formatDate`, `formatDateTime`, `formatPercent` из `src/core/format`;
   - для проверки ролей и прав — исключительно `usePermissions()`, `<RequirePermission>` и `normalizeUserRole()` из `src/core/rbac` (никаких `.role ===` в компонентах);
   - для привязки открытых карточек/шторок к URL (`?item=`, `?repair=`, `?preorder=`, `?client=`, `?shift=`) — `useUrlEntityId` с проверкой равенства параметра перед записью в историю браузера.
3. **Защита данных и главного потока**:
   - никогда не удаляйте и не перезаписывайте очередь неотправленных операций `crm_offline_outbox_v1` при сбросах временного кэша;
   - в `useEffect` с `watch` / `useWatch` перед `setValue` всегда проверяйте `getValues(field) !== nextValue`;
   - для длинных таблиц и мобильных списков ограничивайте первичный DOM-рендер (`50–80` элементов + кнопка «Показать ещё») или используйте виртуализацию;
   - для звуковых сигналов сканера используйте только синглтон `src/utils/scannerAudio.ts`.
4. **Обязательная верификация перед завершением работы**:
   - запустите `npm run verify` (`check:arch` + `tsc --noEmit` + `vitest run` + `vite build`);
   - убедитесь в отсутствии `@ts-ignore`, `console.log` в `src/` и пропущенных (`.skip`) тестов.
