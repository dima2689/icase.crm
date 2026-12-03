-- Read-only snapshot of opening cash and unapplied advances in the legacy ledger.
-- psql -XAt -v point=<legacy-point-uuid> -f prisma/check_pilot_finance.sql
\set ON_ERROR_STOP on
\if :{?pilot_acceptance}
\else
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
\endif

WITH point AS (
  SELECT id FROM public.points WHERE id = :'point'::uuid AND is_active
), last_shift AS (
  SELECT s.id, s.status::text AS status,
    CASE WHEN s.status = 'open'
      THEN s.open_cash + coalesce((SELECT sum(c.amount) FROM public.cash_ops c WHERE c.shift_id = s.id AND c.method = 'cash'),0)
      ELSE s.counted_cash END AS amount
  FROM public.shifts s JOIN point p ON p.id = s.point_id
  ORDER BY (s.status = 'open') DESC, s.opened_at DESC, s.id
  LIMIT 1
), accounts AS (
  SELECT a.id,a.kind,a.noncash,
    CASE WHEN a.kind = 'drawer' THEN coalesce((SELECT amount FROM last_shift),0)
    ELSE a.opening + coalesce((
      SELECT sum(CASE WHEN f.account_id = a.id AND f.kind = 'in' THEN f.amount WHEN f.account_id = a.id THEN -f.amount ELSE 0 END
        + CASE WHEN f.to_account_id = a.id AND f.kind = 'transfer' THEN f.amount ELSE 0 END)
      FROM public.fin_ops f WHERE f.cancelled_at IS NULL AND (f.account_id = a.id OR f.to_account_id = a.id)
    ),0) + CASE WHEN a.noncash THEN coalesce((
      SELECT sum(c.amount) FROM public.cash_ops c WHERE c.method IN ('card','sbp','transfer') AND c.created_at >= a.created_at
    ),0) ELSE 0 END END AS amount
  FROM public.fin_accounts a JOIN point p ON p.id = a.point_id WHERE a.is_active
), advances AS (
  SELECT 'PREORDER' kind, o.id, coalesce(sum(c.amount),0) amount, o.price::numeric AS agreed
  FROM public.preorders o JOIN point p ON p.id = o.point_id
  LEFT JOIN public.cash_ops c ON c.ref = o.num AND c.type IN ('prepay','refund')
  WHERE o.status IN ('waiting','arrived') GROUP BY o.id,o.price
  UNION ALL
  SELECT 'REPAIR', r.id, coalesce(sum(c.amount),0), null::numeric
  FROM public.repairs r JOIN point p ON p.id = r.point_id
  LEFT JOIN public.cash_ops c ON c.ref = r.num AND c.type IN ('prepay','repair','refund')
  WHERE r.status NOT IN ('done','cancel') GROUP BY r.id
), issues AS (
  SELECT 'pointMissingOrInactive' issue WHERE NOT EXISTS (SELECT FROM point)
  UNION ALL SELECT 'cashDrawerCount' WHERE EXISTS (SELECT FROM point) AND (SELECT count(*) FROM accounts WHERE kind = 'drawer') <> 1
  UNION ALL SELECT 'cashNotCounted' WHERE EXISTS (SELECT FROM last_shift WHERE amount IS NULL)
  UNION ALL SELECT 'negativeCashDrawer' WHERE EXISTS (SELECT FROM accounts WHERE kind = 'drawer' AND amount < 0)
  UNION ALL SELECT 'noncashAccountRequiresAllocation' WHERE EXISTS (SELECT FROM accounts WHERE noncash)
  UNION ALL SELECT 'negativeAdvanceBalance' WHERE EXISTS (SELECT FROM advances WHERE amount < 0)
  UNION ALL SELECT 'preorderOverpaid' WHERE EXISTS (SELECT FROM advances WHERE kind = 'PREORDER' AND amount > agreed)
)
SELECT jsonb_build_object(
  'point', :'point'::uuid, 'snapshotAt', transaction_timestamp(),
  'cashShift', (SELECT jsonb_build_object('status',status,'accountingBalanceRub',amount) FROM last_shift),
  'wallets', coalesce((SELECT jsonb_agg(jsonb_build_object('kind',kind,'openingRub',amount,'usesSharedNoncash',noncash) ORDER BY kind,id) FROM accounts),'[]'),
  'sharedWalletsOutsidePoint', (SELECT count(*) FROM public.fin_accounts WHERE point_id IS NULL AND is_active),
  'advanceSummary', coalesce((SELECT jsonb_agg(x ORDER BY x.kind) FROM (
    SELECT kind, count(*) AS "openDocuments", count(*) FILTER (WHERE amount > 0) AS "withAdvance",
      coalesce(sum(amount) FILTER (WHERE amount > 0),0) AS "positiveRub",
      coalesce(sum(amount) FILTER (WHERE amount < 0),0) AS "negativeRub"
    FROM advances GROUP BY kind
  ) x),'[]'),
  'issues', coalesce((SELECT jsonb_agg(issue ORDER BY issue) FROM issues),'[]'),
  'sourceChecksPassed', NOT EXISTS (SELECT FROM issues)
) AS report
\if :{?pilot_acceptance}
\gset pilot_finance_
\else
\g
ROLLBACK;
\endif
