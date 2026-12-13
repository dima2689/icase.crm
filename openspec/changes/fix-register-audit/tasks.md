## 1. Reproduce
- [x] 1.1 Trace rounding, counts, preference and cold startup on the audited release.
- [x] 1.2 Add failing regression tests for form, SQL, totals and startup.

## 2. Correct
- [x] 2.1 Align return quote, quantities, role checks, RPC and fingerprints.
- [x] 2.2 Preserve kopeks and deduplicate split tender receipts.
- [x] 2.3 Prioritize CRM register startup and preserve the explicit offline workspace.

## 3. Verify
- [x] 3.1 Exercise the browser, local database, offline queue, deployment checks and review.

Local verification passed with the four browser suites, eight Node tests, PostgreSQL transaction tests and the release asset checks. Two simultaneous cash returns of 70 against an opening balance of 100 left 30, with one rejection. Review findings on shift locking and missing point assignment were addressed and rechecked.

## 4. POS workspace follow-up
- [x] 4.1 Inspect checkout, register dialogs, offline queue and database procedures.
- [x] 4.2 Reproduce issues with synthetic browser and database fixtures.
- [x] 4.3 Protect register operations, payment and amount validation.
- [x] 4.4 Verify SQL, browser regressions, release assets and review.

Checked synthetic owner and seller checkouts at 320, 390, 810 (landscape) and 1440 px. The release bundle passed the same dialogs. PostgreSQL replayed a partial return once, rejected a stale closing balance and serialized concurrent withdrawals. The browser checks cover acknowledgement loss after customer, stock and drawer refreshes. Local test data only.
