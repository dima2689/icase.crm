#!/usr/bin/env bash
# Сравнивает схему базы с отпечатком рабочей (db/tests/fingerprint.prod.md5).
#   PSQL="docker exec -i supabase-db psql -U postgres -d postgres" db/tests/compare.sh
# Печатает строки, которых нет в рабочей базе (лишние/изменённые здесь), и число строк, которых здесь не хватает.
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
PSQL="${PSQL:-docker exec -i supabase-db psql -U postgres -d postgres}"
$PSQL -qAt -v ON_ERROR_STOP=1 -f - < "$D/fingerprint.sql" > /tmp/fp.lines
python3 - "$D/fingerprint.prod.md5" /tmp/fp.lines "$D/fingerprint.site-media.delta" <<'PY'
import sys,hashlib
prod={l.strip() for l in open(sys.argv[1]) if l.strip() and not l.startswith('#')}
# Keep the captured production baseline intact. Apply only the reviewed, exact
# hashes for the catalogue-media and payment-evidence migration.
import pathlib,re
delta=pathlib.Path(sys.argv[3])
if delta.is_file():
    for line in delta.read_text().splitlines():
        if not line or line.startswith('#'): continue
        if not re.fullmatch(r'[+-][0-9a-f]{10}',line): raise SystemExit('Некорректное ожидаемое изменение схемы: '+line)
        sign,h=line[0],line[1:]
        if sign=='-':
            if h not in prod: raise SystemExit('Исходная строка не найдена: '+h)
            prod.remove(h)
        else:
            if h in prod: raise SystemExit('Строка добавлена повторно: '+h)
            prod.add(h)
lines=[l.rstrip('\n') for l in open(sys.argv[2]) if l.strip()]
h={hashlib.md5(l.encode()).hexdigest()[:10]:l for l in lines}
extra=[h[k] for k in sorted(h) if k not in prod]; missing=sorted(prod-set(h))
print(f"строк здесь: {len(lines)}, в рабочей: {len(prod)}")
for l in extra: print("  + "+l[:220])
if missing: print("  не хватает (хэши строк рабочей базы): "+" ".join(missing))
sys.exit(1 if extra or missing else 0)
PY
