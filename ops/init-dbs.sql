-- Автоматическая инициализация изолированных служебных БД при первом старте ops-postgres.
-- Монтируется в /docker-entrypoint-initdb.d/01-init-dbs.sql (выполняется через psql).
-- Боевая база CRM НЕ затрагивается.

SELECT 'CREATE DATABASE metabase ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'metabase')\gexec

SELECT 'CREATE DATABASE n8n ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'n8n')\gexec

SELECT 'CREATE DATABASE glitchtip ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'glitchtip')\gexec
