#!/usr/bin/env bash
# Выкладка версии iCase на сервер. Запускается из корня распакованной версии (её кладёт GitHub Actions или deploy-mac.sh):
#   sudo deploy/deploy.sh            — бэкап → миграции → функции → CRM → прокси → проверка
#   deploy/deploy.sh --ci            — то же без бэкапа и прокси (проверка в GitHub Actions)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/.." && pwd)"; . "$HERE/lib.sh"
CI_MODE=0; [ "${1:-}" = "--ci" ] && CI_MODE=1
CIF=(); [ $CI_MODE = 1 ] && CIF=(--ci)
VER="${ICASE_VERSION:-$(cat "$ROOT/VERSION" 2>/dev/null || date +%Y%m%d%H%M)}"

[ -f "$ROOT/dist/index.html" ] || die "не найдена сборка фронтенда $ROOT/dist/index.html (выполните npm run build)"

PREV_CADDY_BACKUP=""
if [ $CI_MODE = 0 ]; then
  load_env
  if [ -f "$SB_DIR/icase/Caddyfile" ]; then
    PREV_CADDY_BACKUP="$(mktemp)"
    cp "$SB_DIR/icase/Caddyfile" "$PREV_CADDY_BACKUP"
  fi
  log "версия $VER: бэкап перед выкладкой"
  backup_args=(--local --tag "pre-$VER")
  if [ -e /opt/icase/CURRENT ] || [ -e "$CRM_DIR/index.html" ]; then backup_args+=(--required); fi
  "$HERE/backup.sh" "${backup_args[@]}"
fi

# Never import another release's dependencies. A source-only archive must
# resolve its own lock before this install touches the database or live files.
PM_DIR="$ROOT/services/price-monitor"
if [ "$CI_MODE" = 0 ] && [ -f "$PM_DIR/dist/server.js" ]; then
  if [ ! -f "$PM_DIR/node_modules/jsdom/package.json" ]; then
    docker run --rm -v "$PM_DIR:/app" -w /app node:24-alpine \
      npm ci --omit=dev --ignore-scripts --no-audit --no-fund
  fi
  docker run --rm --network none -v "$PM_DIR:/app:ro" -w /app node:24-alpine \
    node -e "require('jsdom').JSDOM.fragment('<div></div>')" || die "не загружаются зависимости сервиса цен"
fi

log "конфигурация Supabase"
"$HERE/supabase-setup.sh" "${CIF[@]}"

log "функции"
FN_DIR="$SB_DIR/volumes/functions"
for d in "$ROOT"/supabase/functions/*/; do
  n=$(basename "$d"); [ "$n" = tests ] && continue
  rm -rf "$FN_DIR/$n.new"; cp -a "$d" "$FN_DIR/$n.new"; rm -rf "${FN_DIR:?}/${n:?}"; mv "$FN_DIR/$n.new" "$FN_DIR/$n"
done

log "запуск сервисов"
dc up -d --remove-orphans
if ! wait_healthy 420 || ! wait_db 120; then
  if [ "$CI_MODE" = 1 ]; then dc logs --tail 30 supavisor >&2 || true; fi
  die "сервисы не поднялись"
fi
dc restart functions >/dev/null; wait_healthy 120 || die "функции не поднялись"

log "миграции базы"
PSQL="docker exec -i supabase-db psql -U postgres -d postgres" FUNCTIONS_URL="http://functions:9000" "$HERE/migrate.sh" "$ROOT"

log "приложение CRM"
ANON=$(sb_get ANON_KEY)
API_URL="${API_URL:-https://${API_DOMAIN:-localhost:8000}}"
[ $CI_MODE = 1 ] && API_URL="${API_URL_CI:-http://localhost:8000}"
OUT="${CRM_DIR}"; mkdir -p "$(dirname "$OUT")"
STAGE="$OUT.new"; rm -rf "$STAGE"; mkdir -p "$STAGE"

cp -a "$ROOT"/dist/. "$STAGE/"
mkdir -p "$STAGE/js"

if [ $CI_MODE = 0 ] && [ -s /var/lib/icase/price-monitor/market-prices.json ]; then
  mkdir -p "$STAGE/data"
  cp -a /var/lib/icase/price-monitor/market-prices.json "$STAGE/data/market-prices.json"
fi

ALLOW_SIGNUP=false
EMAIL_RECOVERY=false
if [ "$(sb_get DISABLE_SIGNUP)" = false ]; then ALLOW_SIGNUP=true; fi
if [ -n "${SMTP_HOST:-}" ] && [ -n "${SMTP_PASS:-}" ]; then EMAIL_RECOVERY=true; fi
cat > "$STAGE/js/config.js" <<CFG
/* Создано при выкладке ($VER). Публичный (anon) ключ: без входа сотрудника данных не даёт. */
window.ICASE_CONFIG = {
  supabaseUrl: "$API_URL",
  supabaseKey: "$ANON",
  allowSignup: $ALLOW_SIGNUP,
  emailRecovery: $EMAIL_RECOVERY,
  version: "$VER",
  glitchtipDsn: "${GLITCHTIP_DSN:-}"
};
CFG

python3 - "$STAGE" "$VER" <<'PY'
from pathlib import Path
import re
import sys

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

if [ -d "$OUT" ]; then rm -rf "$OUT.old"; mv "$OUT" "$OUT.old"; fi
mv "$STAGE" "$OUT"
if [ $CI_MODE = 0 ]; then
  mkdir -p /opt/icase /opt/icase/bin
  echo "$VER" > /opt/icase/CURRENT
  if [ -f "$HERE/icase-release" ]; then
    install -m 755 "$HERE/icase-release" /opt/icase/bin/icase-release
  fi
fi

if [ $CI_MODE = 0 ]; then
  if [ -f "$ROOT/services/price-monitor/dist/server.js" ]; then
    log "сервис мониторинга цен (:4090)"
    PM_DATA="/var/lib/icase/price-monitor"
    OUT_PARENT="$(dirname "$OUT")"
    OUT_BASE="$(basename "$OUT")"
    mkdir -p "$PM_DATA"
    if [ ! -s "$PM_DATA/sources.json" ] && [ -f "$ROOT/services/price-monitor/sources.json" ]; then
      cp -a "$ROOT/services/price-monitor/sources.json" "$PM_DATA/sources.json"
    fi
    if [ ! -s "$PM_DATA/market-prices.json" ] && [ -f "$OUT/data/market-prices.json" ]; then
      cp -a "$OUT/data/market-prices.json" "$PM_DATA/market-prices.json"
    fi
    docker rm -f icase-price-monitor >/dev/null 2>&1 || true
    if docker run -d --name icase-price-monitor --restart unless-stopped \
      -p 127.0.0.1:4090:4090 \
      -v "$ROOT/services/price-monitor:/app:ro" \
      -v "$PM_DATA:/var/lib/icase/price-monitor" \
      -v "$OUT_PARENT:/srv-crm-parent" \
      -e NODE_ENV=production \
      -e PRICE_MONITOR_PORT=4090 \
      -e PRICE_MONITOR_REQUIRE_AUTH=1 \
      -e PRICE_MONITOR_MAX_BODY_BYTES=65536 \
      -e "PRICE_MONITOR_ALLOWED_ORIGIN=${CRM_DOMAIN:+https://$CRM_DOMAIN}" \
      -e SUPABASE_URL=http://api-gw:8000 \
      -e "SUPABASE_ANON_KEY=$ANON" \
      -e PRICE_MONITOR_SOURCES_PATH=/var/lib/icase/price-monitor/sources.json \
      -e PRICE_MONITOR_OUTPUT_PATH=/var/lib/icase/price-monitor/market-prices.json \
      -e "PRICE_MONITOR_MIRROR_OUTPUT_PATH=/srv-crm-parent/$OUT_BASE/data/market-prices.json" \
      -e PRICE_MONITOR_AUTO_REFRESH=1 \
      -e PRICE_MONITOR_REFRESH_ON_BOOT=1 \
      node:24-alpine node --dns-result-order=ipv4first /app/dist/server.js >/dev/null 2>&1; then
      for net in $(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' icase-caddy 2>/dev/null || true); do
        [ "$net" = "bridge" ] || docker network connect "$net" icase-price-monitor >/dev/null 2>&1 || true
      done
    else
      warn "контейнер icase-price-monitor не запущен — используется снимок /data/market-prices.json"
    fi
  fi

  cp "$HERE/Caddyfile" "$SB_DIR/icase/Caddyfile"
  if ! python3 "$HERE/patch-caddy-bots.py" --skip-config-scan "$HERE/Caddyfile" "$SB_DIR/icase/Caddyfile" "${PREV_CADDY_BACKUP:-}"; then
    warn "не удалось пропатчить Caddyfile для ботов — используется базовый Caddyfile"
    cp "$HERE/Caddyfile" "$SB_DIR/icase/Caddyfile"
  fi
  [ -n "${PREV_CADDY_BACKUP:-}" ] && rm -f "$PREV_CADDY_BACKUP" || true

  if ! docker exec icase-caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    warn "откат к базовому Caddyfile"
    cp "$HERE/Caddyfile" "$SB_DIR/icase/Caddyfile"
  fi
  dc up -d --force-recreate caddy >/dev/null 2>&1 || docker exec icase-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || dc restart caddy
  echo "$VER" > /opt/icase/CURRENT
  # первая выкладка: до неё база была пустой и бэкапа нет — делаем сразу, не дожидаясь ночи
  ls "${BACKUP_DIR:-/var/backups/icase}"/*.gpg >/dev/null 2>&1 || "$HERE/backup.sh" --local --tag "first-$VER"
fi

log "проверка"
"$HERE/healthcheck.sh" "${CIF[@]}" || { alert "выкладка $VER: проверка не прошла"; die "проверка не прошла"; }
log "готово: версия $VER"
