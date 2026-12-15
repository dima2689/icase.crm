#!/usr/bin/env bash
set -euo pipefail
# Скрипт автоматического применения релиза v43 и отправки в GitHub (dima2689/icase.crm)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_REPO="${1:-$(pwd)}"

if [ ! -f "$TARGET_REPO/index.html" ] || [ ! -d "$TARGET_REPO/db/migrations" ]; then
  echo "Ошибка: укажите путь к локальному клону репозитория icase.crm (например: ./apply-and-push.sh ~/icase.crm)" >&2
  exit 1
fi

for f in \
  db/migrations/0021_unlock_legacy_fence_and_crm_orders.sql \
  db/tests/fingerprint.prod.md5 \
  index.html sw.js styles.css \
  js/ui.js js/workspace.js js/pos.js js/site.js \
  js/repairs.js js/repair2.js js/preorder.js \
  js/stock.js js/finance.js js/serial.js js/validate.js js/market-prices.js; do
  mkdir -p "$(dirname "$TARGET_REPO/$f")"
  cp -f "$SCRIPT_DIR/$f" "$TARGET_REPO/$f"
done

cd "$TARGET_REPO"
python3 scripts/principal_gate.py --strict-all .
git add db/migrations/0021_unlock_legacy_fence_and_crm_orders.sql db/tests/fingerprint.prod.md5 index.html sw.js styles.css js/
git status -s
echo "Готово! Для выкатки в прод выполните:"
echo "  git commit -m 'fix(crm): unlock legacy ledger fence, fix dropdowns, full order editor & UI v43' && git push origin main"
