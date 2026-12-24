# AGENTS.md — Архитектурный стандарт iCase CRM

## 1. Стек и структура репозитория
- `src/` + `public/`: Фронтенд CRM (React 18, TypeScript, Vite 5, Mantine v7, TanStack Query, Zod) и Multi-Manifest PWA (`manifest*.webmanifest`, `public/sw.js`).
- `db/` + `db/tests/`: PostgreSQL / PLpgSQL миграции, RPC-функции, триггеры, RLS-политики и эталон схемы `fingerprint.prod.md5`.
- `supabase/functions/`: Deno Edge Functions (`site-api`, `site-sync`, `staff-admin`, `evotor`, `moysklad`, `bot-api`, `market-refresh`).
- `services/price-monitor/`: Автономный Node.js/TypeScript микросервис парсинга прайсов поставщиков и конкурентов (`:4090`).
- `deploy/` + `ops/`: Скрипты атомарной выкладки (`deploy.sh`, `icase-release`), Caddy, резервного копирования в S3 и Docker-инфраструктуры.
- `tests/unit/` + `tests/e2e/`: Модульные тесты Vitest и сквозные браузерные тесты Playwright (E2E, RBAC, UI-вёрстка, контракты БД).
- `integrations/nextjs/` + `prisma/`: Серверный мост интеграции витрины Next.js и ядро workflow-оркестрации.

## 2. Обязательные инварианты
- **Деньги:** Целочисленные копейки (`toKopeks` / `BIGINT` / `INTEGER`) или `NUMERIC(12,2)` в БД; никогда не использовать `FLOAT` или `parseFloat()` на денежных суммах.
- **Склад и серийный учёт:** Движение остатков только через проведённые складские документы (`save_stock_document` + `post_doc`); строгая валидация 15-значного IMEI по алгоритму Луна (`guard_unit_labels`).
- **Безопасность и RLS:** Все `SECURITY DEFINER` функции обязаны явно задавать `SET search_path = public`; продавцы (`seller`) не видят закупочные цены, маржу и закрытые административные разделы.
- **PostgREST пагинация:** Любая выборка из таблиц без верхней границы (`units`, `products`, `sales`, `customers`, `repairs`, `shifts`) обязана обходить лимит PostgREST `max-rows=1000` постраничным `.range(from, to)`.
