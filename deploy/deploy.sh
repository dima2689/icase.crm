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

if [ $CI_MODE = 0 ]; then
  load_env
  log "версия $VER: бэкап перед выкладкой"
  backup_args=(--local --tag "pre-$VER")
  if [ -e /opt/icase/CURRENT ] || [ -e "$CRM_DIR/index.html" ]; then backup_args+=(--required); fi
  "$HERE/backup.sh" "${backup_args[@]}"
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
      node:20-alpine node --dns-result-order=ipv4first /app/dist/server.js >/dev/null 2>&1; then
      for net in $(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' icase-caddy 2>/dev/null || true); do
        [ "$net" = "bridge" ] || docker network connect "$net" icase-price-monitor >/dev/null 2>&1 || true
      done
    else
      warn "контейнер icase-price-monitor не запущен — используется снимок /data/market-prices.json"
    fi
  fi
  PREV_CADDY_BACKUP=""
  if [ -f "$SB_DIR/icase/Caddyfile" ]; then
    PREV_CADDY_BACKUP="$(mktemp)"
    cp "$SB_DIR/icase/Caddyfile" "$PREV_CADDY_BACKUP"
  fi
  cp "$HERE/Caddyfile" "$SB_DIR/icase/Caddyfile"

  python3 - "$HERE/Caddyfile" "$SB_DIR/icase/Caddyfile" "${PREV_CADDY_BACKUP:-}" <<'PYCADDY' || cp "$HERE/Caddyfile" "$SB_DIR/icase/Caddyfile"
import glob
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

base_caddy_path = Path(sys.argv[1])
dest_caddy_path = Path(sys.argv[2])
prev_caddy_path = Path(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] else None

SKIP_PORTS = {22, 80, 443, 3000, 4090, 5432, 6543, 8000, 14091, 18090}

def probe_http(base_url: str):
    checks = [
        ("/nav.js", True),
        ("/telegram-price-bot/nav.js", False),
        ("/api/tradein/status", True),
        ("/telegram-price-bot/api/tradein/status", False),
    ]
    for path, strip_prefix in checks:
        req = urllib.request.Request(base_url + path, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=0.9) as resp:
                code = resp.getcode()
                ctype = (resp.headers.get("Content-Type") or "").lower()
                body = resp.read(4096).decode("utf-8", errors="ignore")
                if path.endswith("/nav.js") and code == 200 and "icase-bot-menu" in body:
                    return strip_prefix
                if path.endswith("/tradein/status") and code == 200 and "application/json" in ctype:
                    return strip_prefix
        except urllib.error.HTTPError as exc:
            ctype = (exc.headers.get("Content-Type") or "").lower() if exc.headers else ""
            if path.endswith("/tradein/status") and exc.code in (401, 403) and ("json" in ctype or exc.code in (401, 403)):
                try:
                    err_body = exc.read(1024).decode("utf-8", errors="ignore")
                except Exception:
                    err_body = ""
                if "<!doctype" not in err_body.lower() and "<html" not in err_body.lower():
                    return strip_prefix
        except Exception:
            continue
    return None

def list_local_listening_ports():
    ports = set()
    for proc_file in ("/proc/net/tcp", "/proc/net/tcp6"):
        p = Path(proc_file)
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8", errors="ignore").splitlines()[1:]:
            parts = line.split()
            if len(parts) < 4 or parts[3] != "0A":
                continue
            try:
                port = int(parts[1].split(":")[1], 16)
                if port not in SKIP_PORTS and 1024 <= port <= 65535:
                    ports.add(port)
            except Exception:
                continue
    return sorted(ports)

def caddy_can_reach(upstream: str, strip_prefix: bool) -> bool:
    test_path = "/api/tradein/status" if strip_prefix else "/telegram-price-bot/api/tradein/status"
    cmd = [
        "docker", "exec", "icase-caddy",
        "sh", "-c",
        f"wget -T 2 -S -O /dev/null http://{upstream}{test_path} 2>&1 || true",
    ]
    try:
        out = subprocess.check_output(cmd, text=True, timeout=4)
        return any(code in out for code in ("HTTP/1.1 200", "HTTP/1.1 401", "HTTP/1.1 403", "HTTP/1.0 200", "HTTP/1.0 401", "HTTP/1.0 403"))
    except Exception:
        return False

def ensure_host_loopback_bridge(target_port: int) -> str:
    direct = f"host.docker.internal:{target_port}"
    subprocess.run(["docker", "rm", "-f", "icase-tg-bot-bridge"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    node_code = (
        "const net=require('net');"
        "net.createServer(c=>{const u=net.connect(" + str(target_port) + ",'127.0.0.1');"
        "c.pipe(u);u.pipe(c);c.on('error',()=>u.destroy());u.on('error',()=>c.destroy());})"
        ".listen(14091,'0.0.0.0');"
    )
    res = subprocess.run(
        [
            "docker", "run", "-d",
            "--name", "icase-tg-bot-bridge",
            "--restart", "unless-stopped",
            "--network", "host",
            "node:20-alpine", "node", "-e", node_code,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if res.returncode == 0:
        return "host.docker.internal:14091"
    return direct

discovered_upstream = None
discovered_strip = True

# 1. Проверяем предыдущий Caddyfile, если в нём уже был рабочий upstream для telegram-price-bot
if prev_caddy_path and prev_caddy_path.exists():
    prev_txt = prev_caddy_path.read_text(encoding="utf-8", errors="ignore")
    m = re.search(
        r"(handle_path|handle)\s+/telegram-price-bot[^
]*\{[^}]*?reverse_proxy\s+([^\s\{;]+)",
        prev_txt,
        re.DOTALL,
    )
    if m:
        cand_directive, cand_upstream = m.group(1), m.group(2).strip()
        cand_strip = (cand_directive == "handle_path") or ("strip_prefix /telegram-price-bot" in prev_txt)
        if cand_upstream.startswith("unix/") or caddy_can_reach(cand_upstream, cand_strip):
            discovered_upstream = cand_upstream
            discovered_strip = cand_strip

# 2. Проверяем локальные TCP-порты на хосте
if not discovered_upstream:
    for port in list_local_listening_ports():
        strip_res = probe_http(f"http://127.0.0.1:{port}")
        if strip_res is not None:
            discovered_strip = strip_res
            direct_up = f"host.docker.internal:{port}"
            if caddy_can_reach(direct_up, discovered_strip):
                discovered_upstream = direct_up
            else:
                bridged_up = ensure_host_loopback_bridge(port)
                discovered_upstream = bridged_up
            break

# 3. Проверяем Docker-контейнеры, если бот запущен в контейнере без проброса порта на хост
if not discovered_upstream:
    try:
        ps_out = subprocess.check_output(
            ["docker", "ps", "--format", "{{.Names}}"], text=True, timeout=4
        ).splitlines()
        caddy_nets = subprocess.check_output(
            ["docker", "inspect", "-f", "{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}", "icase-caddy"],
            text=True,
            timeout=4,
        ).split()
        for cname in ps_out:
            if any(k in cname.lower() for k in ("bot", "tradein", "price")) and cname not in ("icase-price-monitor", "icase-tg-bot-bridge"):
                for net in caddy_nets:
                    if net != "bridge":
                        subprocess.run(["docker", "network", "connect", net, cname], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                for p_cand in (8000, 8080, 8081, 8090, 8091, 5000, 3000):
                    if caddy_can_reach(f"{cname}:{p_cand}", True):
                        discovered_upstream = f"{cname}:{p_cand}"
                        discovered_strip = True
                        break
                    if caddy_can_reach(f"{cname}:{p_cand}", False):
                        discovered_upstream = f"{cname}:{p_cand}"
                        discovered_strip = False
                        break
            if discovered_upstream:
                break
    except Exception:
        pass

# 4. Включаем умное конкурентное ценообразование (-500 ₽ к рынку), если в JSON-конфиге бота оно ещё выключено
for root_dir in ("/opt", "/srv", "/var/lib"):
    for jf in glob.glob(root_dir + "/**/*bot*/**/*.json", recursive=True) + glob.glob(root_dir + "/**/*tradein*/**/*.json", recursive=True):
        if "node_modules" in jf or "/releases/" in jf:
            continue
        jp = Path(jf)
        try:
            payload = json.loads(jp.read_text(encoding="utf-8"))
        except Exception:
            continue
        if isinstance(payload, dict) and isinstance(payload.get("smart"), dict) and "competitive" in payload["smart"]:
            if not payload["smart"].get("competitive"):
                payload["smart"]["competitive"] = True
                payload["smart"]["undercut"] = payload["smart"].get("undercut") or 500
                jp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        elif isinstance(payload, dict) and "competitive" in payload and "undercut" in payload and "rules" in payload:
            if not payload.get("competitive"):
                payload["competitive"] = True
                payload["undercut"] = payload.get("undercut") or 500
                jp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

# 5. Записываем правила /telegram-price-bot/* в Caddyfile (API -> в Python-сервис, nav.js/nav.css -> пустые 200, HTML -> в нативную CRM)
caddy_src = base_caddy_path.read_text(encoding="utf-8")
anchor = "	@price_monitor path /api/market-prices* /price-monitor /price-monitor/*"

nav_neutralizer = """	# Нативная интеграция Telegram-бота и Trade-in бота внутри iCase CRM (отключаем дублирующий внешний nav.js)
	handle /telegram-price-bot/nav.js {
		header Content-Type "application/javascript; charset=utf-8"
		header Cache-Control "no-store"
		respond "/* integrated into iCase CRM */" 200
	}
	handle /telegram-price-bot/nav.css {
		header Content-Type "text/css; charset=utf-8"
		header Cache-Control "no-store"
		respond "/* integrated into iCase CRM */" 200
	}
"""

api_block = ""
if discovered_upstream:
    strip_line = "		uri strip_prefix /telegram-price-bot
" if discovered_strip else ""
    if discovered_upstream.startswith("unix/"):
        proxy_block = f"		reverse_proxy {discovered_upstream}
"
    else:
        proxy_block = (
            f"		reverse_proxy {discovered_upstream} {{
"
            f"			transport http {{
"
            f"				read_timeout 90s
"
            f"				write_timeout 90s
"
            f"			}}
"
            f"		}}
"
        )
    api_block = (
        f"	handle /telegram-price-bot/api/* {{
"
        f"{strip_line}"
        f"{proxy_block}"
        f"	}}
"
    )
    print(f"[icase] подключён прокси /telegram-price-bot/api/* -> {discovered_upstream} (strip={discovered_strip})")

if anchor in caddy_src:
    patched = caddy_src.replace(anchor, nav_neutralizer + api_block + "
" + anchor, 1)
    dest_caddy_path.write_text(patched, encoding="utf-8")
PYCADDY
  [ -n "${PREV_CADDY_BACKUP:-}" ] && rm -f "$PREV_CADDY_BACKUP" || true

  if ! docker exec icase-caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    warn "откат к базовому Caddyfile"
    cp "$HERE/Caddyfile" "$SB_DIR/icase/Caddyfile"
  fi
  docker exec icase-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || dc restart caddy
  echo "$VER" > /opt/icase/CURRENT
  # первая выкладка: до неё база была пустой и бэкапа нет — делаем сразу, не дожидаясь ночи
  ls "${BACKUP_DIR:-/var/backups/icase}"/*.gpg >/dev/null 2>&1 || "$HERE/backup.sh" --local --tag "first-$VER"
fi

log "проверка"
"$HERE/healthcheck.sh" "${CIF[@]}" || { alert "выкладка $VER: проверка не прошла"; die "проверка не прошла"; }
log "готово: версия $VER"
