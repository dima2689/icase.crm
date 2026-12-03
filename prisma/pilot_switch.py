#!/usr/bin/env python3
"""Generate an administrator's transaction for pilot activation, pause or resume."""
import argparse
import json
import re
import unicodedata
import uuid

from check_pilot_acceptance import render as acceptance_report

ACTIONS = ("activate", "pause", "resume")


def bounded(text, label, limit, required=True):
    text = text.strip()
    if (required and not text) or len(text) > limit or any(unicodedata.category(c) in {"Cc", "Cs"} for c in text):
        raise ValueError(f"{label}: use up to {limit} printable characters")
    return text


def render(*, point, actor, commit, action, reason, approval_ref, request):
    if action not in ACTIONS:
        raise ValueError("Unknown action")
    point, actor, request = [str(uuid.UUID(str(value))) for value in (point, actor, request)]
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Commit must be a full lower-case Git SHA")
    intent = {
        "point": point, "actor": actor, "request": request, "commit": commit, "action": action,
        "reason": bounded(reason, "Reason", 500),
        "approvalRef": bounded(approval_ref, "Field acceptance reference", 160, required=action == "activate"),
    }
    # Supply text as hex so quotes, psql metacommands and newlines cannot become SQL.
    data = json.dumps(intent, ensure_ascii=False).encode("utf-8").hex()
    start = rf"""\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL search_path TO pg_catalog, pg_temp;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';
SET LOCAL idle_in_transaction_session_timeout = '15s';
SELECT set_config('icase.pilot_intent',convert_from(decode('{data}','hex'),'UTF8'),true) AS saved \gset
SELECT pg_advisory_xact_lock(hashtextextended('{request}',983)) IS NULL AS locked \gset

-- The request lock and Store row are shared by all control operations.
-- Hold the Store row through the audit and the flag update.
DO $guard$
DECLARE args jsonb := current_setting('icase.pilot_intent')::jsonb;
 st icase_next."Store"; digest text := icase_next.wf_digest(args);
 prior icase_next."AuditLog"; mark boolean;
BEGIN
 SELECT * INTO st FROM icase_next."Store" WHERE id=(args->>'point')::uuid FOR UPDATE;
 IF st.id IS NULL OR st."isTest" OR NOT st.active THEN
  RAISE EXCEPTION 'Нужна активная точка вне QA-режима';
 END IF;
 IF NOT EXISTS (
  SELECT FROM icase_next."StoreRole" r JOIN icase_next."User" u ON u.id=r."userId" AND u.active
  WHERE r."storeId"=st.id AND u.id=(args->>'actor')::uuid AND r.role='OWNER'
 ) THEN RAISE EXCEPTION 'Требуется действующий владелец этой точки' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM icase_next."AuditLog" a
 WHERE a.entity='PilotCutover' AND a."requestId"=(args->>'request')::uuid ORDER BY a.id DESC LIMIT 1;
 IF FOUND AND prior."afterData"->>'intentDigest' IS DISTINCT FROM digest THEN
  RAISE EXCEPTION 'Ключ операции уже занят'; END IF;
 PERFORM set_config('icase.pilot_replayed',(prior.id IS NOT NULL)::text,true);
 SELECT EXISTS(SELECT FROM public.icase_legacy_cutover WHERE point_id=st.id) INTO mark;
 IF st."workflowUiEnabled" AND NOT mark THEN
  RAISE EXCEPTION 'Новый учёт включён без блокировки старого. Нужна ручная сверка состояния'; END IF;
 IF prior.id IS NULL THEN
  IF args->>'action'='activate' AND mark THEN
   RAISE EXCEPTION 'Точка уже переключалась. Для продолжения используйте возобновление'; END IF;
  IF args->>'action'='pause' AND (NOT mark OR NOT st."workflowUiEnabled") THEN
   RAISE EXCEPTION 'Пауза возможна только у включённой точки'; END IF;
  IF args->>'action'='resume' AND (NOT mark OR st."workflowUiEnabled") THEN
   RAISE EXCEPTION 'Возобновить можно только точку на паузе'; END IF;
 END IF;
END
$guard$;
SELECT current_setting('icase.pilot_replayed')::boolean AS pilot_replayed \gset
"""
    # Activation freezes legacy inputs (including catalogue and mapping updates)
    # briefly. NOWAIT makes it fail closed if another writer is in flight.
    # Lock the legacy tables BEFORE the point row, like a legacy writer.
    fence_inputs = r"""SELECT EXISTS(SELECT FROM icase_next."AuditLog" WHERE entity='PilotCutover'
 AND "requestId"=(current_setting('icase.pilot_intent')::jsonb->>'request')::uuid) AS pilot_preexisting \gset
\if :pilot_preexisting
\else
LOCK TABLE public.cash_ops, public.fin_accounts, public.fin_ops, public.points,
 public.preorders, public.products, public.repairs, public.returns, public.sales,
 public.shifts, public.stock, public.stock_docs, public.stock_movements, public.units, public.warehouses
 IN SHARE MODE NOWAIT;
\endif
"""
    if action == "activate":
        i = start.index("-- The request lock")
        start = start[:i] + fence_inputs + start[i:]

    if action in ("activate", "resume"):
        # Reuse the exact preflight and evaluate it while the point is locked.
        start += (
            r"""\if :pilot_replayed
\else
""" + acceptance_report(point, commit, capture=True)
            + r"""SELECT set_config('icase.pilot_snapshot',:'pilot_acceptance_report',true) AS saved \gset
\endif
"""
        )
    return start + r"""DO $transition$
DECLARE args jsonb := current_setting('icase.pilot_intent')::jsonb;
 p uuid := (args->>'point')::uuid;
 who uuid := (args->>'actor')::uuid;
 req uuid := (args->>'request')::uuid;
 op text := args->>'action';
 before_mode text;
 goal text;
 verification jsonb;
 checkpoint_at timestamptz;
 checkpoint_rows bigint;
BEGIN
 IF current_setting('icase.pilot_replayed')::boolean THEN RETURN; END IF;
 before_mode := CASE op WHEN 'activate' THEN 'LEGACY' WHEN 'pause' THEN 'ACTIVE' ELSE 'PAUSED' END;
 goal := CASE WHEN op='pause' THEN 'PAUSED' ELSE 'ACTIVE' END;
 IF op IN ('activate','resume') THEN
  verification := current_setting('icase.pilot_snapshot')::jsonb;
  IF (verification#>>'{release,schemaReady}')::boolean IS DISTINCT FROM true
   OR (verification#>>'{cutover,privateReturnStorageConfigured}')::boolean IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Миграции, защита старой кассы или закрытое хранилище не подтверждены';
  END IF;
 END IF;
 IF op='activate' THEN
  IF (verification->>'dataChecksPassed')::boolean IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'После блокировки точка не прошла итоговую сверку данных';
  END IF;
  IF EXISTS(SELECT FROM public.shifts WHERE point_id=p AND status='open') THEN
   RAISE EXCEPTION 'Перед переключением закройте смену в старой кассе';
  END IF;
  IF EXISTS(SELECT FROM icase_next."CashShift" WHERE "storeId"=p AND "closedAt" IS NULL) THEN
   RAISE EXCEPTION 'В новом учёте уже есть открытая смена';
  END IF;
  checkpoint_at := clock_timestamp();
  INSERT INTO icase_next."PilotHandoverBaseline"(id,"storeId","capturedAt") VALUES(req,p,checkpoint_at);
  INSERT INTO icase_next."PilotHandoverRow"("baselineId",area,"rowKey",fingerprint)
   SELECT req,r.area,r."rowKey",r.fingerprint FROM icase_next.wf_pilot_handover_rows_v1(p) r;
  GET DIAGNOSTICS checkpoint_rows = ROW_COUNT;
  INSERT INTO public.icase_legacy_cutover(point_id,locked_at) VALUES(p,checkpoint_at);
 END IF;

 UPDATE icase_next."Store" SET "workflowUiEnabled"=(goal='ACTIVE') WHERE id=p;
 INSERT INTO icase_next."AuditLog"("storeId","userId",entity,"entityId",action,reason,"beforeData","afterData","requestId")
 VALUES(p,who,'PilotCutover',p::text,upper(op),args->>'reason',
  jsonb_build_object('mode',before_mode),
  jsonb_build_object('mode',goal,'candidateCommit',args->>'commit',
   'fieldAcceptanceRef',nullif(args->>'approvalRef',''),'baselineRows',checkpoint_rows,'intentDigest',icase_next.wf_digest(args)),req);
END
$transition$;

SELECT jsonb_build_object(
 'operation',current_setting('icase.pilot_intent')::jsonb->>'action',
 'replayed',current_setting('icase.pilot_replayed')::boolean,
 'mode',CASE WHEN s."workflowUiEnabled" THEN 'ACTIVE'
        WHEN EXISTS(SELECT FROM public.icase_legacy_cutover WHERE point_id=s.id) THEN 'PAUSED' ELSE 'LEGACY' END,
 'legacyWriteBlocked',EXISTS(SELECT FROM public.icase_legacy_cutover WHERE point_id=s.id),
 'newWritesEnabled',s."workflowUiEnabled") AS report
 FROM icase_next."Store" s WHERE s.id=(current_setting('icase.pilot_intent')::jsonb->>'point')::uuid
\gset pilot_result_
COMMIT;
SELECT :'pilot_result_report'::jsonb;
"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=ACTIONS)
    parser.add_argument("--point", required=True, type=uuid.UUID)
    parser.add_argument("--actor", required=True, type=uuid.UUID)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--reason", required=True)
    parser.add_argument("--approval-ref", default="")
    parser.add_argument("--request", type=uuid.UUID, default=uuid.uuid4())
    args = parser.parse_args()
    try:
        print(render(**vars(args)), end="")
    except ValueError as error:
        parser.error(str(error))
