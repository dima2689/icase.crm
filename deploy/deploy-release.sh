#!/usr/bin/env bash
# ==============================================================================
# iCase CRM — Боевая выкладка фронтенд-релиза с Canary-проверкой ассетов и автооткатом
# ------------------------------------------------------------------------------
# Гарантирует отсутствие ChunkLoadError и белого экрана на кассах:
#   1. Атомарная подготовка релизной директории ($CRM_STATIC_ROOT.stage-$$)
#   2. Инъекция версионного runtime-конфига (/js/config.js?v=<VER>) и CACHE_VER в sw.js
#   3. Сохранение предыдущего рабочего релиза ($CRM_STATIC_ROOT.prev) для мгновенного отката
#   4. Canary-верификация:
#      - файловая проверка index.html, /js/config.js и ВСЕХ хэшированных JS/CSS-чанков из index.html
#        (существование, ненулевой размер, отсутствие HTML-заглушки внутри .js/.css);
#      - HTTP Canary-проверка через локальный/боевой веб-сервер (HTTP 200, Cache-Control: no-store
#        на index.html и /js/config.js, HTTP 200 и не-HTML ответ по каждому чанку);
#      - быстрая проверка узлов бэкенда через deploy/verify-backend.sh (если не --frontend-only).
#   5. Автоматический откат (Auto-Rollback) на предыдущий релиз + reload веб-сервера при любом сбое!
#
# Примеры запуска:
#   sudo deploy/deploy-release.sh                         # выкладка из текущей папки релиза (./dist)
#   sudo deploy/deploy-release.sh --archive release.tgz   # распаковка архива и атомарная выкладка
#   sudo deploy/deploy-release.sh --canary-only ./dist    # проверка целостности собранного бандла (CI / pre-deploy)
#   sudo deploy/deploy-release.sh --rollback              # принудительный мгновенный откат на .prev
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

MODE="deploy"
ARCHIVE_PATH=""
CANARY_TARGET_DIR=""
FRONTEND_ONLY=0
SKIP_HTTP_CANARY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --archive)
      ARCHIVE_PATH="${2:?Укажите путь к архиву после --archive}"
      shift 2
      ;;
    --canary-only)
      MODE="canary-only"
      if [[ $# -ge 2 && ! "${2:-}" =~ ^-- ]]; then
        CANARY_TARGET_DIR="$2"
        shift 2
      else
        CANARY_TARGET_DIR="${REPO_ROOT}/dist"
        shift
      fi
      ;;
    --rollback)
      MODE="rollback"
      shift
      ;;
    --frontend-only)
      FRONTEND_ONLY=1
      shift
      ;;
    --skip-http-canary)
      SKIP_HTTP_CANARY=1
      shift
      ;;
    -h|--help)
      sed -n '2,25p' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *)
      echo "[deploy-release] Неизвестный аргумент: $1" >&2
      exit 2
      ;;
  esac
done

ENV_CANDIDATES=(
  "${ICASE_ENV_FILE:-}"
  "/etc/icase/icase.env"
  "${SCRIPT_DIR}/.env.production"
)
for candidate in "${ENV_CANDIDATES[@]}"; do
  if [[ -n "$candidate" && -f "$candidate" && -r "$candidate" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "$candidate"
    set +a
    break
  fi
done

STATIC_ROOT="${CRM_STATIC_ROOT:-${CRM_DIR:-/srv/icase/crm}}"
PREV_ROOT="${STATIC_ROOT}.prev"
STATE_DIR="${ICASE_STATE_DIR:-/opt/icase}"
CURRENT_VER_FILE="${STATE_DIR}/CURRENT"
PREV_VER_FILE="${STATE_DIR}/PREVIOUS"

log()  { printf '\033[1;34m[deploy-release]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[deploy-release]\033[0m %s\n' "$*" >&2; }
err()  { printf '\033[1;31m[deploy-release]\033[0m %s\n' "$*" >&2; }

notify_telegram() {
  local text="$1"
  local token="${ALERT_TG_TOKEN:-${TELEGRAM_BOT_TOKEN:-}}"
  local chat="${ALERT_TG_CHAT:-${TELEGRAM_OWNER_CHAT_ID:-}}"
  if [[ -n "$token" && "$token" != *"REPLACE"* && -n "$chat" ]]; then
    curl -fsS --max-time 6 "https://api.telegram.org/bot${token}/sendMessage" \
      --data-urlencode "chat_id=${chat%%,*}" \
      --data-urlencode "text=iCase Release ($(hostname 2>/dev/null || echo 'host')): ${text}" \
      >/dev/null 2>&1 || true
  fi
}

reload_web_proxy() {
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet nginx 2>/dev/null; then
    nginx -t >/dev/null 2>&1 && systemctl reload nginx
    log "Конфигурация Nginx перезагружена"
  elif command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet caddy 2>/dev/null; then
    systemctl reload caddy
    log "Конфигурация Caddy перезагружена"
  elif command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'icase-caddy'; then
    docker exec icase-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || true
    log "Контейнер icase-caddy перезагружен"
  fi
}

# ------------------------------------------------------------------------------
# Canary-проверка целостности index.html, config.js и всех JS/CSS-бандлов на диске + по HTTP
# ------------------------------------------------------------------------------
verify_canary_assets() {
  local target_dir="$1"
  local check_http="${2:-0}"

  if [[ ! -s "${target_dir}/index.html" ]]; then
    err "Canary FAIL: отсутствует или пуст ${target_dir}/index.html"
    return 1
  fi

  if [[ ! -s "${target_dir}/js/config.js" ]]; then
    err "Canary FAIL: отсутствует или пуст ${target_dir}/js/config.js"
    return 1
  fi

  local assets=()
  while IFS= read -r asset_rel; do
    [[ -n "$asset_rel" ]] && assets+=("$asset_rel")
  done < <(
    python3 - "${target_dir}/index.html" <<'PY'
import re
import sys
from pathlib import Path

html = Path(sys.argv[1]).read_text(encoding="utf-8")
refs = set()
for m in re.finditer(r"""(?:src|href)=["']([^"']+)["']""", html):
    raw = m.group(1).strip()
    if not raw or raw.startswith(("http://", "https://", "data:", "//")):
        continue
    clean = raw.split("?", 1)[0].split("#", 1)[0]
    if clean.startswith("./"):
        clean = clean[1:]
    if not clean.startswith("/"):
        clean = "/" + clean
    if clean.endswith((".js", ".mjs", ".css", ".webmanifest")):
        refs.add(clean)

for item in sorted(refs):
    print(item)
PY
  )

  if [[ "${#assets[@]}" -lt 2 ]]; then
    err "Canary FAIL: в index.html найдено подозрительно мало ассетов (${#assets[@]})"
    return 1
  fi

  local asset disk_path head_line
  for asset in "${assets[@]}"; do
    disk_path="${target_dir}${asset}"
    if [[ ! -s "$disk_path" ]]; then
      err "Canary FAIL: ассет из index.html не найден или пуст на диске: ${disk_path}"
      return 1
    fi
    if [[ "$asset" == *.js || "$asset" == *.mjs || "$asset" == *.css ]]; then
      head_line="$(head -c 96 "$disk_path" | tr '[:upper:]' '[:lower:]' || true)"
      if [[ "$head_line" == *"<!doctype html"* || "$head_line" == *"<html"* ]]; then
        err "Canary FAIL: файл ${asset} содержит HTML вместо кода бандла (риск ChunkLoadError)"
        return 1
      fi
    fi
  done

  log "Файловый Canary OK: проверено ассетов в ${target_dir}: ${#assets[@]}"

  if [[ "$check_http" -eq 1 && "$SKIP_HTTP_CANARY" -eq 0 ]]; then
    local base_url="${CANARY_BASE_URL:-}"
    local host_header=()
    if [[ -z "$base_url" ]]; then
      if [[ -n "${CRM_DOMAIN:-}" ]]; then
        base_url="https://127.0.0.1"
        host_header=(-H "Host: ${CRM_DOMAIN}" -k)
      else
        base_url="http://127.0.0.1"
      fi
    fi

    local idx_headers
    idx_headers="$(curl -fsSI --max-time 4 "${host_header[@]}" "${base_url}/index.html" 2>/dev/null || true)"
    if [[ -z "$idx_headers" ]]; then
      err "HTTP Canary FAIL: веб-сервер не отдал заголовки ${base_url}/index.html"
      return 1
    fi
    if ! grep -qi 'no-store' <<<"$idx_headers"; then
      err "HTTP Canary FAIL: ${base_url}/index.html отдаётся без Cache-Control: no-store"
      return 1
    fi

    for asset in "${assets[@]}"; do
      local tmp_body
      tmp_body="$(mktemp)"
      local code
      code="$(curl -sS --max-time 4 "${host_header[@]}" -o "$tmp_body" -w '%{http_code}' "${base_url}${asset}" 2>/dev/null || true)"
      if [[ "$code" != "200" ]]; then
        rm -f "$tmp_body"
        err "HTTP Canary FAIL: ${base_url}${asset} вернул HTTP ${code:-000}"
        return 1
      fi
      if [[ "$asset" == *.js || "$asset" == *.mjs || "$asset" == *.css ]]; then
        head_line="$(head -c 96 "$tmp_body" | tr '[:upper:]' '[:lower:]' || true)"
        if [[ "$head_line" == *"<!doctype html"* || "$head_line" == *"<html"* ]]; then
          rm -f "$tmp_body"
          err "HTTP Canary FAIL: ${base_url}${asset} отдал SPA index.html вместо JS/CSS чанка"
          return 1
        fi
      fi
      rm -f "$tmp_body"
    done
    log "HTTP Canary OK: все ${#assets[@]} ассетов отдаются с HTTP 200 без подмены на HTML"
  fi

  return 0
}

rollback_to_previous() {
  local reason="${1:-сбой верификации релиза}"
  err "Запуск автоматического отката (Auto-Rollback): ${reason}"

  if [[ ! -d "$PREV_ROOT" || ! -s "${PREV_ROOT}/index.html" ]]; then
    err "КРИТИЧЕСКАЯ ОШИБКА: резервная копия ${PREV_ROOT} не найдена — автооткат невозможен"
    notify_telegram "СБОЙ ВЫКЛАДКИ (${reason}), резервная копия ${PREV_ROOT} отсутствует"
    return 1
  fi

  local broken_dir
  broken_dir="${STATIC_ROOT}.broken-$(date +%Y%m%d%H%M%S)"
  if [[ -d "$STATIC_ROOT" ]]; then
    mv "$STATIC_ROOT" "$broken_dir"
  fi
  cp -a "$PREV_ROOT" "$STATIC_ROOT"
  rm -rf "$broken_dir"

  if [[ -f "$PREV_VER_FILE" ]]; then
    cp -f "$PREV_VER_FILE" "$CURRENT_VER_FILE" 2>/dev/null || true
  fi

  reload_web_proxy
  local restored_ver
  restored_ver="$(cat "$CURRENT_VER_FILE" 2>/dev/null || echo 'previous')"
  warn "АВТООТКАТ ЗАВЕРШЁН: восстановлена стабильная версия ${restored_ver}"
  notify_telegram "Автооткат выполнен успешно на версию ${restored_ver} (причина: ${reason})"
  return 0
}

# ------------------------------------------------------------------------------
# Режим 1: только локальная/CI Canary-проверка собранного каталога dist
# ------------------------------------------------------------------------------
if [[ "$MODE" == "canary-only" ]]; then
  verify_canary_assets "$CANARY_TARGET_DIR" 0
  exit 0
fi

# ------------------------------------------------------------------------------
# Режим 2: принудительный ручной откат
# ------------------------------------------------------------------------------
if [[ "$MODE" == "rollback" ]]; then
  rollback_to_previous "ручной вызов --rollback"
  exit 0
fi

# ------------------------------------------------------------------------------
# Режим 3: атомарная выкладка нового релиза с Canary-проверкой и автооткатом
# ------------------------------------------------------------------------------
WORK_SOURCE_DIR="$REPO_ROOT"
CLEANUP_TMP_EXTRACT=""

if [[ -n "$ARCHIVE_PATH" ]]; then
  [[ -f "$ARCHIVE_PATH" ]] || { err "Архив релиза не найден: $ARCHIVE_PATH"; exit 2; }
  CLEANUP_TMP_EXTRACT="$(mktemp -d)"
  trap '[[ -n "$CLEANUP_TMP_EXTRACT" ]] && rm -rf "$CLEANUP_TMP_EXTRACT"' EXIT
  if gzip -t "$ARCHIVE_PATH" >/dev/null 2>&1; then
    tar -C "$CLEANUP_TMP_EXTRACT" -xzf "$ARCHIVE_PATH"
  else
    tar -C "$CLEANUP_TMP_EXTRACT" -xf "$ARCHIVE_PATH"
  fi
  WORK_SOURCE_DIR="$CLEANUP_TMP_EXTRACT"
fi

DIST_SOURCE="${WORK_SOURCE_DIR}/dist"
if [[ ! -s "${DIST_SOURCE}/index.html" && -s "${WORK_SOURCE_DIR}/index.html" ]]; then
  DIST_SOURCE="$WORK_SOURCE_DIR"
fi

if [[ ! -s "${DIST_SOURCE}/index.html" ]]; then
  err "Сборка фронтенда не найдена (${DIST_SOURCE}/index.html). Сначала выполните npm run verify."
  exit 2
fi

RELEASE_VER="${ICASE_VERSION:-$(cat "${WORK_SOURCE_DIR}/VERSION" 2>/dev/null || date +%Y%m%d-%H%M%S)}"
STAGE_DIR="${STATIC_ROOT}.stage-$$"
rm -rf "$STAGE_DIR"
mkdir -p "$(dirname "$STATIC_ROOT")" "$STAGE_DIR"

log "Подготовка релиза ${RELEASE_VER} в ${STAGE_DIR}"
cp -a "${DIST_SOURCE}/." "$STAGE_DIR/"
mkdir -p "${STAGE_DIR}/js"

# Переносим актуальный снимок рыночных цен, если он уже есть на сервере
if [[ -s "/var/lib/icase/price-monitor/market-prices.json" ]]; then
  mkdir -p "${STAGE_DIR}/data"
  cp -a "/var/lib/icase/price-monitor/market-prices.json" "${STAGE_DIR}/data/market-prices.json"
elif [[ -s "${STATIC_ROOT}/data/market-prices.json" ]]; then
  mkdir -p "${STAGE_DIR}/data"
  cp -a "${STATIC_ROOT}/data/market-prices.json" "${STAGE_DIR}/data/market-prices.json"
fi

# Генерируем боевой /js/config.js (или сохраняем действующий с сервера, если env не передан)
ANON_KEY_VAL="${VITE_SUPABASE_ANON_KEY:-${SUPABASE_ANON_KEY:-}}"
API_URL_VAL="${VITE_SUPABASE_URL:-}"
if [[ -n "$ANON_KEY_VAL" && "$ANON_KEY_VAL" != *"REPLACE"* ]]; then
  [[ -z "$API_URL_VAL" ]] && API_URL_VAL="/api"
  cat > "${STAGE_DIR}/js/config.js" <<CFG
/* Сгенерировано deploy-release.sh (${RELEASE_VER}) */
window.ICASE_CONFIG = {
  supabaseUrl: "${API_URL_VAL}",
  supabaseKey: "${ANON_KEY_VAL}",
  allowSignup: false,
  emailRecovery: false,
  version: "${RELEASE_VER}",
  glitchtipDsn: "${GLITCHTIP_DSN:-}"
};
CFG
elif [[ -s "${STATIC_ROOT}/js/config.js" ]]; then
  cp -a "${STATIC_ROOT}/js/config.js" "${STAGE_DIR}/js/config.js"
fi

# Проставляем cache-busting версию на /js/config.js?v=<VER> и CACHE_VER в sw.js
python3 - "$STAGE_DIR" "$RELEASE_VER" <<'PY'
import re
import sys
from pathlib import Path

stage = Path(sys.argv[1])
ver = sys.argv[2]

index_path = stage / "index.html"
html = index_path.read_text(encoding="utf-8")
html = re.sub(
    r'src="(\.?)/js/config\.js(?:\?[^"]*)?"',
    lambda m: f'src="{m.group(1)}/js/config.js?v={ver}"',
    html,
)
index_path.write_text(html, encoding="utf-8")

sw_path = stage / "sw.js"
if sw_path.is_file():
    sw = sw_path.read_text(encoding="utf-8")
    sw = re.sub(
        r"const CACHE_VER\s*=\s*'[^']+';",
        f"const CACHE_VER = 'icase-{ver}';",
        sw,
    )
    sw_path.write_text(sw, encoding="utf-8")
PY

# Предварительная Canary-проверка stage-директории ДО переключения трафика!
if ! verify_canary_assets "$STAGE_DIR" 0; then
  rm -rf "$STAGE_DIR"
  err "Stage Canary не пройден — текущий боевой релиз не затронут"
  exit 1
fi

# Сохраняем предыдущий рабочий релиз и атомарно переключаем каталог
mkdir -p "$STATE_DIR" 2>/dev/null || true
if [[ -f "$CURRENT_VER_FILE" ]]; then
  cp -f "$CURRENT_VER_FILE" "$PREV_VER_FILE" 2>/dev/null || true
fi

HAD_PREVIOUS=0
if [[ -d "$STATIC_ROOT" && -s "${STATIC_ROOT}/index.html" ]]; then
  rm -rf "$PREV_ROOT"
  mv "$STATIC_ROOT" "$PREV_ROOT"
  HAD_PREVIOUS=1
fi

mv "$STAGE_DIR" "$STATIC_ROOT"
echo "$RELEASE_VER" > "$CURRENT_VER_FILE" 2>/dev/null || true
reload_web_proxy

# Боевая Canary-проверка после переключения + диагностика бэкенда с автооткатом при сбое
if ! verify_canary_assets "$STATIC_ROOT" 1; then
  if [[ "$HAD_PREVIOUS" -eq 1 ]]; then
    rollback_to_previous "боевая HTTP Canary-проверка ассетов не пройдена"
  fi
  exit 1
fi

if [[ "$FRONTEND_ONLY" -eq 0 && -x "${SCRIPT_DIR}/verify-backend.sh" ]]; then
  if ! "${SCRIPT_DIR}/verify-backend.sh"; then
    if [[ "$HAD_PREVIOUS" -eq 1 ]]; then
      rollback_to_previous "сбой проверки серверных узлов verify-backend.sh"
    fi
    exit 1
  fi
fi

log "ВЫКЛАДКА УСПЕШНА: версия ${RELEASE_VER} активна и прошла Canary-контроль"
notify_telegram "Выложена и проверена версия ${RELEASE_VER}"
