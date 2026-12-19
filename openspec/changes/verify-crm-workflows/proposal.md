## Why
The cashier audit did not exercise the other CRM screens, linked dialogs or settlement workflows. Check them against the deployed version on isolated data and correct reproducible failures.

## What Changes
- Exercise navigation, role-specific screens, common forms and business transactions.
- Resolve confirmed discrepancies in repairs, preorders, order payments, purchasing and downstream views.
- Retest the production build with intercepted data requests.

## Capabilities
### New Capabilities
- `crm-integrity`: CRM workflow and settlement checks.

## Impact
Shared browser helpers, CRM views, PostgreSQL operations, tests and cached assets. No historical data corrections or live business operations.

## Repair workspace follow-up
Check the dedicated repair workspace from intake to handover or cancellation, including employee roles, inventory, customer records, documents and responsive controls.

## v213
Audit contact changes and pending custom order lines in retail forms.

## v214
Verify receipt, writeoff, price and card edits. Allow management to delete only clients with no history.

## v215
Correct stale receipt profit after returns without altering transactions.
