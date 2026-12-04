#!/usr/bin/env bash
# Сквозная проверка живого стека (в GitHub Actions после выкладки):
# вход владельца, чтение под владельцем, RPC, хранилище, staff-admin, закрытость для анонима.
#   API=http://localhost:8000 ANON=... EMAIL=... PASS=... tests/smoke.sh
set -euo pipefail
: "${API:?}" "${ANON:?}" "${EMAIL:?}" "${PASS:?}"
F=0; ok(){ echo "  ✓ $*"; }; bad(){ echo "  ✗ $*"; F=1; }
j(){ python3 -c "import json,sys;d=json.load(sys.stdin);print(eval(sys.argv[1]))" "$1"; }

TOK=$(curl -fsS "$API/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | j 'd["access_token"]') && ok "вход владельца" || { bad "вход не удался"; exit 1; }
H=(-H "apikey: $ANON" -H "Authorization: Bearer $TOK")

r=$(curl -fsS "${H[@]}" "$API/rest/v1/staff?select=role"); [[ "$r" == *owner* ]] && ok "владелец видит сотрудников" || bad "staff: $r"
c=$(curl -s -o /dev/null -w '%{http_code}' "${H[@]}" -X POST -H "Content-Type: application/json" -d '{}' "$API/rest/v1/rpc/staff_touch"); [[ "$c" == 20* ]] && ok "RPC staff_touch $c" || bad "RPC staff_touch $c"
r=$(curl -fsS "${H[@]}" "$API/rest/v1/settings?select=shop_name"); [[ "$r" == *iCase* ]] && ok "настройки читаются" || bad "settings: $r"
point_id=$(python3 -c 'import uuid; print(uuid.uuid4())')
point_args=$(printf '{"p_id":"%s","p_name":"Smoke-точка-%s","p_address":null,"p_phone":null,"p_patent_no":null,"p_evotor_store_id":null,"p_is_active":true}' "$point_id" "$point_id")
point_rpc="$API/rest/v1/rpc/create_point_with_warehouse"
created=$(curl -fsS "${H[@]}" -H "Content-Type: application/json" -d "$point_args" "$point_rpc")
replayed=$(curl -fsS "${H[@]}" -H "Content-Type: application/json" -d "$point_args" "$point_rpc")
[[ "$created" == true && "$replayed" == false ]] && ok "RPC создаёт точку и подтверждает повтор" || bad "RPC создания точки: $created/$replayed"
assigned=$(curl -fsS "${H[@]}" "$API/rest/v1/points?id=eq.$point_id&select=cash_wh,service_wh" |
  j 'd[0]["cash_wh"] if len(d) == 1 and d[0]["cash_wh"] == d[0]["service_wh"] else None')
warehouse=$(curl -fsS "${H[@]}" "$API/rest/v1/warehouses?point_id=eq.$point_id&select=id" |
  j 'd[0]["id"] if len(d) == 1 else None')
[[ "$assigned" != None && "$assigned" == "$warehouse" ]] && ok "у точки один склад для кассы и сервиса" || bad "склад точки не совпал"
context_rpc="$API/rest/v1/rpc/pos_startup_context"
context=$(curl -fsS "${H[@]}" -H "Content-Type: application/json" -d '{}' "$context_rpc")
valid_context=$(printf '%s' "$context" | j "d['employee']['role'] == 'owner' and any(p['id'] == '$point_id' and p['cash_wh'] == '$assigned' for p in d['points'])")
[[ "$valid_context" == True ]] && ok "касса читает сотрудника и выбранную точку одним запросом" || bad "кассовый контекст не совпал"
lookup_rpc="$API/rest/v1/rpc/pos_opening_search"
lookup_product=$(python3 -c 'import uuid; print(uuid.uuid4())')
lookup_doc=$(python3 -c 'import uuid; print(uuid.uuid4())')
lookup_code="SMOKE-$lookup_product"
json=(-H "Content-Type: application/json")
curl -fsS "${H[@]}" "${json[@]}" -o /dev/null "$API/rest/v1/products" \
  -d "{\"id\":\"$lookup_product\",\"name\":\"Товар $lookup_code\",\"barcode\":\"$lookup_code\",\"price\":500,\"track_serial\":true}"
curl -fsS "${H[@]}" "${json[@]}" -o /dev/null "$API/rest/v1/stock_docs" \
  -d "{\"id\":\"$lookup_doc\",\"type\":\"in\",\"wh_to\":\"$warehouse\"}"
curl -fsS "${H[@]}" "${json[@]}" -o /dev/null "$API/rest/v1/stock_doc_lines" \
  -d "{\"doc_id\":\"$lookup_doc\",\"product_id\":\"$lookup_product\",\"new_units\":[{\"serial_no\":\"SN-$lookup_code\"}]}"
curl -fsS "${H[@]}" "${json[@]}" -o /dev/null "$API/rest/v1/rpc/post_doc" -d "{\"p_doc\":\"$lookup_doc\"}"
for search in "Товар $lookup_code" "$lookup_code" "SN-$lookup_code"; do
  found=$(curl -fsS "${H[@]}" "${json[@]}" "$lookup_rpc" -d "{\"p_query\":\"$search\",\"p_point\":\"$point_id\"}" |
    j "any(r.get('id') == '$lookup_product' and r.get('qty') == 1 and 'cost' not in r for r in d)")
  [[ "$found" == True ]] && ok "ранний поиск находит товар и остаток" || bad "ранний поиск не вернул товар с остатком"
done
exact_rpc="$API/rest/v1/rpc/pos_opening_search_exact"
exact=$(curl -fsS "${H[@]}" "${json[@]}" "$exact_rpc" -d "{\"p_query\":\"sn-$lookup_code\",\"p_point\":\"$point_id\"}" |
  j "len(d) == 1 and d[0].get('id') == '$lookup_product' and bool(d[0].get('unit_id')) and d[0].get('status') == 'in_stock' and d[0].get('local') is True and d[0].get('price') == 500 and 'cost' not in d[0] and 'qty' not in d[0]")
[[ "$exact" == True ]] && ok "ранний поиск серийника вернул конкретный экземпляр" || bad "ранний поиск не вернул точный экземпляр"
aggregate=$(curl -fsS "${H[@]}" "${json[@]}" "$exact_rpc" -d "{\"p_query\":\"$lookup_code\",\"p_point\":\"$point_id\"}" |
  j "any(r.get('id') == '$lookup_product' and r.get('qty') == 1 and 'unit_id' not in r for r in d)")
[[ "$aggregate" == True ]] && ok "поиск штрихкода сохранил остаток модели" || bad "поиск штрихкода не вернул остаток модели"
checkout_args=$(printf '{"p_point":"%s","p":{"p_wh":null}}' "$point_id")
r=$(curl -sS "${H[@]}" -H "Content-Type: application/json" -d "$checkout_args" "$API/rest/v1/rpc/create_pos_sale")
[[ $(printf '%s' "$r" | j 'd.get("code") if isinstance(d,dict) else ""') == 23514 ]] &&
  ok "кассовый RPC отклоняет продажу без назначенного склада" || bad "кассовый RPC: ${r:0:180}"

printf '\xff\xd8\xff\xe0smoke' > /tmp/smoke.jpg
c=$(curl -s -o /tmp/st.out -w '%{http_code}' "${H[@]}" -H "Content-Type: image/jpeg" --data-binary @/tmp/smoke.jpg "$API/storage/v1/object/repair-photos/smoke/test-$RANDOM$RANDOM.jpg")
[ "$c" = 200 ] && ok "фото загружается в repair-photos" || bad "storage upload $c $(cat /tmp/st.out)"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $ANON" -H "Content-Type: image/jpeg" --data-binary @/tmp/smoke.jpg "$API/storage/v1/object/repair-photos/smoke/anon.jpg")
[[ "$c" == 4* ]] && ok "аноним не загружает фото ($c)" || bad "аноним загрузил фото ($c)"

r=$(curl -s "${H[@]}" -H "Content-Type: application/json" -d '{"action":"list"}' "$API/functions/v1/staff-admin"); [[ "$r" == *"$EMAIL"* ]] && ok "staff-admin отвечает владельцу" || bad "staff-admin: ${r:0:200}"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $ANON" -H "Content-Type: application/json" -d '{"action":"list"}' "$API/functions/v1/staff-admin"); [[ "$c" == 4* ]] && ok "staff-admin без входа — $c" || bad "staff-admin без входа — $c"

for t in customers sales repairs staff points; do
  r=$(curl -s -H "apikey: $ANON" "$API/rest/v1/$t?select=*&limit=1"); [[ "$r" == "[]" || "$r" == *code* || "$r" == *message* ]] && ok "аноним: $t закрыта" || bad "аноним читает $t: ${r:0:120}"
done
c=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $ANON" -X POST -H "Content-Type: application/json" -d '{}' "$API/rest/v1/rpc/staff_touch"); [[ "$c" == 4* ]] && ok "аноним не вызывает RPC ($c)" || bad "аноним вызвал RPC ($c)"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $ANON" -H "Content-Type: application/json" -d '{}' "$context_rpc")
[[ "$c" == 4* ]] && ok "аноним не читает кассовый контекст ($c)" || bad "аноним вызвал кассовый контекст ($c)"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $ANON" "${json[@]}" "$lookup_rpc" -d "{\"p_query\":\"$lookup_code\",\"p_point\":\"$point_id\"}")
[[ "$c" == 4* ]] && ok "аноним не вызывает ранний поиск ($c)" || bad "аноним вызвал ранний поиск ($c)"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $ANON" "${json[@]}" -d "{\"p_query\":\"$lookup_code\",\"p_point\":\"$point_id\"}" "$exact_rpc")
[[ "$c" == 4* ]] && ok "аноним не вызывает поиск экземпляра ($c)" || bad "аноним вызвал поиск экземпляра ($c)"
c=$(curl -s -o /dev/null -w '%{http_code}' "$API/auth/v1/signup" -H "apikey: $ANON" -H "Content-Type: application/json" -d '{"email":"x@y.ru","password":"Passw0rd!x"}')
echo "  · регистрация: $c (на сервере должна быть выключена)"
exit $F
