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
