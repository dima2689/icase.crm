#!/usr/bin/env bash
# Сквозной тест сборщика. Только локальный одноразовый стенд CI.
set -euo pipefail
: "${API:?}" "${ANON:?}" "${EMAIL:?}" "${PASS:?}"
[[ "$API" == 'http://localhost:8000' ]] || { echo 'Тест только для стенда CI'; exit 2; }
tok=$(curl -fsS -m 15 "$API/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])')
endpoint="$API/functions/v1/market-refresh"
code=$(curl -sS -m 20 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' "$endpoint")
[[ "$code" == 403 ]] || { echo "Без входа: HTTP $code вместо 403"; exit 1; }
auth=(-H "apikey: $ANON" -H "Authorization: Bearer $tok" -H 'Content-Type: application/json')
curl -fsS -m 15 "${auth[@]}" -d '{"p_id":"gstore52","p_enabled":false}' "$API/rest/v1/rpc/market_competitor_set_enabled" >/dev/null
curl -fsS -m 15 "${auth[@]}" -d '{"p_name":"CI Test Store","p_origin":"https://market-fixture.example.com"}' "$API/rest/v1/rpc/market_competitor_add" >/dev/null
result=$(curl -sS -m 55 "${auth[@]}" -d '{}' "$endpoint")
python3 -c '
import json,sys
d=json.load(sys.stdin)
if d.get("busy") is not True and not (isinstance(d.get("updated"), int) and d["updated"]+d.get("failed",-1)==4):
    sys.exit("Нет результата запуска сборщика: "+str(d.get("error") or "неизвестный ответ"))
' <<<"$result"
for _ in $(seq 1 25); do
  state=$(curl -fsS -m 10 "${auth[@]}" -d '{}' "$API/rest/v1/rpc/market_collect_status")
  if python3 -c '
import json,sys
d=json.load(sys.stdin)
if d.get("failureStage"):
    print("Сбор остановился на этапе", d["failureStage"], file=sys.stderr)
sources=d.get("sources",[])
enabled=[s for s in sources if s["enabled"]]
sys.exit(not (d.get("startedAt") and not d.get("running") and not d.get("failureStage")
    and len(sources) == 5 and len(enabled) == 4 and all(s["status"] in {"ok","error"} for s in enabled)
    and any(s["name"]=="CI Test Store" and s["kind"]=="woo-store" for s in enabled)
    and any(s["id"]=="gstore52" and not s["enabled"] and s["status"] is None for s in sources)))
' <<<"$state"; then
    echo 'Обход сохранил статусы активных источников, включая добавленный, и пропустил отключённый'
    exit 0
  fi
  sleep 2
done
echo 'Итог сбора не записан'
exit 1
