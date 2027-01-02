#!/usr/bin/env bash
set -euo pipefail
ref=$(cd "${1:?pass reference checkout}" && pwd)
test "$(git -C "$ref" rev-parse HEAD)" = "fb328539ba249086917316c01c93b76e774aec6a"
test -f "$ref/dist/index.html"
test -f dist/index.html
test ! -e ui-results
mkdir -p ui-results/expected ui-results/actual
# Use identical fixtures from the frozen commit for both renders.
mkdir -p tests/visual/frozen/{e2e/helpers,fixtures}
sed -e "s@const req = window.indexedDB.open@if (location.pathname === '/customer-display') return; const req = window.indexedDB.open@" -e "s@path.resolve(process.cwd(), 'dist')@process.env.UI_DIST!@" "$ref/tests/e2e/helpers/mockApi.ts" > tests/visual/frozen/e2e/helpers/mockApi.ts
grep -q 'DIST_DIR = process.env.UI_DIST!' tests/visual/frozen/e2e/helpers/mockApi.ts
sed "s@const TODAY_DATE = .*@const TODAY_DATE = '2026-12-24';@" "$ref/tests/fixtures/mockData.ts" > tests/visual/frozen/fixtures/mockData.ts
export UI_DIST="$ref/dist"
pw=('./node_modules/.bin/playwright' test --config tests/visual/playwright.config.ts)
UI_PASS=expected "${pw[@]}"
export UI_DIST="$PWD/dist"
UI_PASS=actual "${pw[@]}"
diff -u <(ls ui-results/expected/*.png | xargs -n1 basename | sort) <(ls ui-results/actual/*.png | xargs -n1 basename | sort)
# Keep authored styles, theme and icons byte-identical.
for path in src/styles src/theme.ts public/icons; do
  diff -qr "$ref/$path" "$path"
done
