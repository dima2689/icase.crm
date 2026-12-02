#!/usr/bin/env python3
"""Render the approved workflow migrations for a fresh schema, atomically."""
import hashlib
from pathlib import Path
import re
import sys
import uuid


def render(directory):
    paths = sorted(directory.glob("*/migration.sql"))
    if not paths:
        raise ValueError("No workflow migrations found")

    yield r"""\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SELECT pg_advisory_xact_lock(hashtextextended('icase-next-bootstrap',0));
DO $bootstrap$
BEGIN
  IF to_regnamespace('icase_next') IS NOT NULL
     OR to_regprocedure('public.icase_workspace(uuid,text,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'Новую схему нельзя устанавливать поверх существующей. Нужна сверка миграций.';
  END IF;
END
$bootstrap$;"""
    records = []
    for path in paths:
        name = path.parent.name
        if not re.fullmatch(r"\d{14}_[a-z0-9_]+", name):
            raise ValueError(f"Invalid migration name: {name}")
        raw = path.read_bytes()
        lines = raw.decode("utf-8").splitlines(keepends=True)
        tx = [i for i, line in enumerate(lines) if line.strip().upper() in {"BEGIN;", "COMMIT;", "ROLLBACK;"}]
        if [lines[i].strip() for i in tx] != ["BEGIN;", "COMMIT;"]:
            raise ValueError(f"Unexpected transactions in {name}")
        if any(line.strip() and not line.lstrip().startswith("--") for line in lines[:tx[0]] + lines[tx[1]+1:]):
            raise ValueError(f"Unexpected SQL outside transaction in {name}")
        yield f"-- {name}\n" + "".join(lines[tx[0]+1:tx[1]])
        records.append((str(uuid.uuid5(uuid.NAMESPACE_URL, "icase.crm/" + name)), hashlib.sha256(raw).hexdigest(), name))
    yield """CREATE TABLE icase_next._prisma_migrations (
  id varchar(36) PRIMARY KEY,
  checksum varchar(64) NOT NULL,
  finished_at timestamptz,
  migration_name varchar(255) NOT NULL,
  logs text,
  rolled_back_at timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  applied_steps_count integer NOT NULL DEFAULT 0
);"""
    for ident, digest, name in records:
        yield block(ident, digest, name)
    yield """DO $guard$
BEGIN
  IF EXISTS (SELECT FROM icase_next."Store") THEN
    RAISE EXCEPTION 'Установка схемы не должна создавать или переключать точки';
  END IF;
END
$guard$;
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT jsonb_build_object('workflowSchemaInstalled',true,'stores',count(*),'pilotEnabled',false)
FROM icase_next."Store";"""


def block(ident, digest, name):
    return (
        "INSERT INTO icase_next._prisma_migrations (id,checksum,migration_name,finished_at,applied_steps_count) "
        f"VALUES('{ident}','{digest}','{name}',clock_timestamp(),1);"
    )


if __name__ == "__main__":
    print("\n".join(render(Path(sys.argv[1]))))
