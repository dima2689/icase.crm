#!/usr/bin/env bash
# ==============================================================================
# iCase CRM — Быстрая диагностика всех серверных узлов за <= 5 секунд
# Поддерживает как стек Caddy + Docker Supabase (/opt/icase/supabase),
# так и стек Nginx + PM2 (/etc/icase/icase.env).
# Проверяет:
#   1. Веб-сервер / обратный прокси (Nginx, host Caddy и/или Docker icase-caddy)
#   2. Основной бэкенд API (Supabase GoTrue + Edge Functions RBAC 401)
#   3. Микросервис мониторинга цен (price-monitor /health)
#   4. Доступность PostgreSQL 15
#   5. Связь с внешним WordPress / WooCommerce REST API (/wp-json/)
# ==============================================================================
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SB_ENV_FILE="${SB_DIR:-/opt/icase/supabase}/.env"
ENV_CANDIDATES=(
  "${ICASE_ENV_FILE:-}"
  "/etc/icase/icase.env"
  "${SCRIPT_DIR}/.env.production"
)

LOADED_ENV=""
for candidate in "${ENV_CANDIDATES[@]}"; do
  if [[ -n "$candidate" && -f "$candidate" && -r "$candidate" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "$candidate"
    set +a
    LOADED_ENV="$candidate"
    break
  fi
done

sb_env_get() {
  local key="$1"
  if [[ -f "$SB_ENV_FILE" && -r "$SB_ENV_FILE" ]]; then
    sed -n "s/^${key}=//p" "$SB_ENV_FILE" | tail -n 1 | tr -d '\r'
  fi
}

BACKEND_PORT="${BACKEND_API_PORT:-8000}"
PM_PORT="${PRICE_MONITOR_PORT:-4090}"
PG_PORT="${POSTGRES_PORT:-$(sb_env_get POSTGRES_PORT)}"
PG_PORT="${PG_PORT:-5432}"
ANON_KEY="${SUPABASE_ANON_KEY:-${VITE_SUPABASE_ANON_KEY:-$(sb_env_get ANON_KEY)}}"
WP_URL="${WC_SITE_URL:-${SITE_ORIGIN:-$(sb_env_get WC_SITE_URL)}}"

FAILURES=0
WARNINGS=0

ok_msg()   { printf '  \033[32m[OK]\033[0m   %s\n' "$1"; }
warn_msg() { printf '  \033[33m[WARN]\033[0m %s\n' "$1"; WARNINGS=$((WARNINGS + 1)); }
fail_msg() { printf '  \033[31m[FAIL]\033[0m %s\n' "$1"; FAILURES=$((FAILURES + 1)); }

echo "=== iCase CRM · Быстрая проверка бэкенда и интеграций ==="
if [[ -n "$LOADED_ENV" ]]; then
  echo "Конфиг окружения: $LOADED_ENV"
else
  echo "Конфиг окружения: переменные среды по умолчанию"
fi
echo ""

# ------------------------------------------------------------------------------
# 1. Веб-сервер (Nginx / host Caddy / Docker icase-caddy)
# ------------------------------------------------------------------------------
WEB_OK=0
if command -v systemctl >/dev/null 2>&1; then
  if systemctl is-active --quiet nginx 2>/dev/null; then
    ok_msg "Веб-сервер Nginx активен (systemd: active)"
    WEB_OK=1
  elif systemctl is-active --quiet caddy 2>/dev/null; then
    ok_msg "Веб-сервер Caddy активен (systemd: active)"
    WEB_OK=1
  fi
fi

if [[ "$WEB_OK" -eq 0 ]] && command -v docker >/dev/null 2>&1; then
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'icase-caddy'; then
    ok_msg "Контейнер обратного прокси icase-caddy активен"
    WEB_OK=1
  fi
fi

if [[ "$WEB_OK" -eq 0 ]]; then
  if pgrep -x nginx >/dev/null 2>&1; then
    ok_msg "Процесс Nginx запущен"
    WEB_OK=1
  elif pgrep -x caddy >/dev/null 2>&1; then
    ok_msg "Процесс Caddy запущен"
    WEB_OK=1
  else
    fail_msg "Веб-сервер (Nginx / Caddy / icase-caddy) не запущен"
  fi
fi

# ------------------------------------------------------------------------------
# 2. Основной API бэкенда (локальный Kong :8000 либо https://$API_DOMAIN)
# ------------------------------------------------------------------------------
API_BASE=""
if [[ -n "${API_DOMAIN:-}" ]]; then
  API_BASE="https://${API_DOMAIN}"
else
  API_BASE="http://127.0.0.1:${BACKEND_PORT}"
fi

AUTH_HEADERS=()
if [[ -n "$ANON_KEY" && "$ANON_KEY" != *"REPLACE"* ]]; then
  AUTH_HEADERS=(-H "apikey: ${ANON_KEY}")
fi

API_HEALTH_CODE="$(curl -sS --max-time 1.8 "${AUTH_HEADERS[@]}" -o /dev/null -w '%{http_code}' "${API_BASE}/auth/v1/health" 2>/dev/null || true)"
API_HEALTH_CODE="${API_HEALTH_CODE:-000}"

# Если задан API_DOMAIN, но локально DNS ведёт наружу или проверяем напрямую порт :8000 — пробуем резервный локальный адрес
if [[ "$API_HEALTH_CODE" != "200" && "$API_BASE" != "http://127.0.0.1:${BACKEND_PORT}" ]]; then
  ALT_CODE="$(curl -sS --max-time 1.2 "${AUTH_HEADERS[@]}" -o /dev/null -w '%{http_code}' "http://127.0.0.1:${BACKEND_PORT}/auth/v1/health" 2>/dev/null || true)"
  if [[ "$ALT_CODE" == "200" ]]; then
    API_BASE="http://127.0.0.1:${BACKEND_PORT}"
    API_HEALTH_CODE="200"
  fi
fi

if [[ "$API_HEALTH_CODE" == "200" ]]; then
  EDGE_CODE="$(curl -sS --max-time 1.8 -o /dev/null -w '%{http_code}' -X POST "${API_BASE}/functions/v1/staff-admin" -H 'Content-Type: application/json' -d '{"action":"list"}' 2>/dev/null || true)"
  EDGE_CODE="${EDGE_CODE:-000}"
  if [[ "$EDGE_CODE" == "401" ]]; then
    ok_msg "Основной API (${API_BASE}) и Edge Functions работают штатно (GoTrue=200, RBAC guard=401)"
  else
    warn_msg "GoTrue API отвечает (200), но Edge Function staff-admin вернула HTTP ${EDGE_CODE} вместо 401"
  fi
else
  fail_msg "Основной API (${API_BASE}/auth/v1/health) недоступен (HTTP ${API_HEALTH_CODE})"
fi

# ------------------------------------------------------------------------------
# 3. Микросервис мониторинга цен (price-monitor /health)
# ------------------------------------------------------------------------------
PM_BODY="$(curl -fsS --max-time 1.5 "http://127.0.0.1:${PM_PORT}/health" 2>/dev/null || true)"
if [[ "$PM_BODY" == *'"ok":true'* ]]; then
  ok_msg "Сервис price-monitor (127.0.0.1:${PM_PORT}/health) отвечает: ok=true"
else
  fail_msg "Сервис price-monitor (127.0.0.1:${PM_PORT}/health) не отвечает"
fi

# ------------------------------------------------------------------------------
# 4. База данных PostgreSQL
# ------------------------------------------------------------------------------
PG_OK=0
if command -v docker >/dev/null 2>&1; then
  DB_CONTAINER="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -E '^supabase-db$|postgres' | head -n 1 || true)"
  if [[ -n "$DB_CONTAINER" ]] && docker exec "$DB_CONTAINER" pg_isready -q -U "${POSTGRES_USER:-postgres}" -t 1 2>/dev/null; then
    ok_msg "PostgreSQL доступен в контейнере ${DB_CONTAINER}"
    PG_OK=1
  fi
fi

if [[ "$PG_OK" -eq 0 ]] && command -v pg_isready >/dev/null 2>&1; then
  if pg_isready -q -h 127.0.0.1 -p "$PG_PORT" -t 1 2>/dev/null; then
    ok_msg "PostgreSQL доступен на 127.0.0.1:${PG_PORT}"
    PG_OK=1
  fi
fi

if [[ "$PG_OK" -eq 0 ]]; then
  if (echo >/dev/tcp/127.0.0.1/"$PG_PORT") >/dev/null 2>&1; then
    ok_msg "TCP-сокет PostgreSQL 127.0.0.1:${PG_PORT} открыт"
  else
    fail_msg "PostgreSQL недоступен ни в контейнере supabase-db, ни на 127.0.0.1:${PG_PORT}"
  fi
fi

# ------------------------------------------------------------------------------
# 5. Связь с WordPress / WooCommerce REST API
# ------------------------------------------------------------------------------
if [[ -n "$WP_URL" && "$WP_URL" != *"REPLACE"* ]]; then
  CLEAN_WP_URL="${WP_URL%/}"
  WP_CODE="$(curl -sSL --max-time 2.0 -o /dev/null -w '%{http_code}' "${CLEAN_WP_URL}/wp-json/" 2>/dev/null || true)"
  WP_CODE="${WP_CODE:-000}"
  if [[ "$WP_CODE" == "200" ]]; then
    ok_msg "WordPress REST API (${CLEAN_WP_URL}/wp-json/) доступен (HTTP 200)"
  else
    fail_msg "WordPress REST API (${CLEAN_WP_URL}/wp-json/) вернул HTTP ${WP_CODE}"
  fi
else
  warn_msg "Переменная WC_SITE_URL не задана — проверка WordPress REST API пропущена"
fi

# ------------------------------------------------------------------------------
# Итог
# ------------------------------------------------------------------------------
echo ""
if [[ "$FAILURES" -eq 0 ]]; then
  printf '\033[32mИТОГ: ВСЕ КРИТИЧЕСКИЕ УЗЛЫ ИСПРАВНЫ\033[0m (ошибок: 0, предупреждений: %d)\n' "$WARNINGS"
  exit 0
else
  printf '\033[31mИТОГ: ОБНАРУЖЕНЫ СБОИ\033[0m (ошибок: %d, предупреждений: %d)\n' "$FAILURES" "$WARNINGS"
  exit 1
fi
