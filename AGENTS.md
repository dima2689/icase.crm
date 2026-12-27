# Архитектурный контракт iCase CRM (`AGENTS.md`)

Данный документ определяет обязательные инженерные правила разработки фронтенда iCase CRM (`React 18 + TypeScript + Mantine v7 + TanStack Query v5 + Supabase`). Все правила проверяются автоматически при каждом запуске `npm run check:arch`, `npm run build` и `npm run verify`.

## 1. Архитектурное ядро (`src/core/`)

Весь инфраструктурный код централизован в `src/core/` и разделён на 5 изолированных подсистем:

- **`src/core/storage/createStorageSlot.ts` и `src/hooks/usePersistedState.ts`** — версионированное и безопасное хранение в `localStorage`:
  - чтение всегда проходит через `try/catch`, проверку `version` и валидацию схемы `zod` (`schema.safeParse`); при устаревшей версии или повреждённом JSON слот вызывает `migrate(oldData, oldVersion)` либо самоисцеляется через `fallback`;
  - запись выполняется только при реальном изменении сериализованной строки (`lastSerialized`), защищена от `QuotaExceededError` (автоочистка временных ключей `crm_scroll_*` без удаления критичных данных);
  - межвкладочная синхронизация использует уникальный `TAB_ID` и флаг `isExternalUpdate`, полностью исключая пинг-понг циклы ререндеров;
  - в `usePersistedState` значение `defaultValue` изолировано в `useRef`, поэтому передача литералов `[]` или `{}` никогда не вызывает бесконечный цикл `useEffect`.

- **`src/core/ui/`** — защищённые базовые UI-примитивы над Mantine v7:
  - `SafeSelect` и `SafeMultiSelect` принимают любые ID (`string | number | null | undefined`), приводят `value` и `data[].value` к `String(...)`, отфильтровывают пустые опции и автоматически удаляют дубликаты `value` (защита от падения Mantine Combobox);
  - `SafeNumberInput` и `MoneyInput` всегда возвращают конечное число (`number`, никогда не `NaN` и не отрицательное при `min >= 0`) и корректно переживают очистку поля во время ввода;
  - `SafeModal` и `SafeDrawer` по умолчанию устанавливают `closeOnClickOutside={false}`, включают `fullScreen` на мобильных экранах, поддерживают закреплённый `footer` и изолируют сбои дочернего дерева внутри `CrmErrorBoundary`.

- **`src/core/format/`** — безопасные форматтеры `formatMoney`, `formatDate`, `formatDateTime`, `formatPercent`:
  - на любых невалидных входных данных (`undefined`, `null`, `NaN`, `""`, битая строка даты) возвращают `'—'`, исключая `NaN ₽`, `undefined` и `Invalid Date` в интерфейсе.

- **`src/core/api/`** — Anti-Corruption Layer и сетевая защита:
  - `normalizers.ts` (`normalizeApiUser`, `normalizeApiStockRow`, `normalizeApiRepair`, `normalizeApiPreorder`, `normalizeApiShift`) приводит строковые цены к конечным `number`, `null`-списки — к `[]`;
  - `serverClock.ts` вычисляет `serverTimeOffset` по HTTP-заголовку `Date` (защита от сбитых часов на кассовом ПК), проставляет `X-Idempotency-Key` для мутаций из офлайн-очереди и ограничивает сетевые запросы жёсткими таймаутами (`12000 мс` для обычных запросов, `5000 мс` для стартовой проверки сессии).

- **`src/core/rbac/permissions.ts`** — единый источник правды по ролям и правам доступа:
  - любые варианты роли владельца/администратора (`owner`, `владелец`, `admin`, `administrator`, `superadmin`, `director`, а также флаги `is_owner`, `is_admin`, `is_superuser`) нормализуются в полный доступ без индивидуальных ограничений;
  - в `src/pages/`, `src/features/` и `src/components/` запрещены прямые проверки `.role ===` / `.role !==` — используйте только `usePermissions()`, `<RequirePermission>` или `normalizeUserRole()`.

- **`src/core/boot/`** — отказоустойчивый старт и модульная изоляция:
  - все соединения `IndexedDB` обязаны назначать `db.onversionchange = () => db.close()`;
  - стартовая гидратация кэша защищена сторожевым таймером `1500 мс`, а фоновая запись снимка выполняется через `requestIdleCallback` не чаще 1 раза в `10 секунд` с лимитом `2.5 МБ`;
  - при задержке старта дольше `4 секунд` пользователю доступна кнопка `«Восстановить запуск (сбросить временный кэш)»`;
  - неотправленная офлайн-очередь `crm_offline_outbox_v1` неприкосновенна при любых автосбросах кэша;
  - каждый раздел обёрнут в `ZoneErrorBoundary` с кнопкой `«Перезапустить раздел»`, сбрасывающей фильтры только упавшего модуля.

## 2. Запрещённые антипаттерны (блокируются `npm run check:arch`)

1. Прямые проверки `.role ===` или `.role !==` в UI-слое (`src/pages/`, `src/features/`, `src/components/`).
2. Переходы внутри SPA через `window.location.href = ...`.
3. Создание `new AudioContext` / `webkitAudioContext` вне `src/utils/scannerAudio.ts`.
4. Директивы `@ts-ignore` и `@ts-expect-error` в `src/`.
5. Оставленные `console.log(...)` в `src/`.
6. Вызовы `indexedDB.open(...)` без обработчика `onversionchange`.
7. Вызовы `setValue(...)` внутри `useEffect` без предварительной проверки `currentValue !== nextValue` и вызовы `setSearchParams` / `history.pushState` без проверки равенства текущего URL-параметра.
8. Использование ASCII `\b` или `\w` рядом с кириллицей в регулярных выражениях.

## 3. Обязательный чек перед каждым коммитом

Перед коммитом любой задачи выполните единую команду верификации:

```bash
npm run verify
```

Команда последовательно запускает `npm run check:arch`, `tsc --noEmit`, `vitest run` и `vite build`. Коммит разрешён только при коде возврата `0`.
