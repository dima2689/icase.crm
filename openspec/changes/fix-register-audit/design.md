## Context
The deployment serves a shared CRM and standalone register. Sale items carry integer quantity, line discount and stable line ids. Older partial refunds may differ from the calculated amount.

## Goals / Non-Goals
Correct new returns, receipt counts, preference and startup. Preserve the original checks for employee, shift, payment and inventory. Leave prior ledger records intact.

## Decisions
Use cumulative rounding in kopeks ordered by sale item id, then cumulative rounding for the number of units already returned and newly requested. Cap the quote by actual unrefunded money. Preserve the existing manager/owner reduction option. Reject invalid quantities and server overpayments. Deduplicate sale refs when counting payments. Enter the staged startup path only for an authorized register route. Reassert explicit CRM choice during offline activation without allowing CRM access before verification.

## Risks / Trade-offs
A cached older client can present a rounded quote. Reject an incorrect seller amount and prompt for refresh. Keep previous manual reductions separate from new amounts. Check both script loading modes and offline restarts.

## Migration Plan
Apply the additive numbered function replacement in the normal deployment. Refresh clients via the versioned worker. No ledger backfill. If necessary restore the prior function definition in a forward migration after accounting review.

## POS workspace follow-up
Capture point, shift and opening balance snapshot for closing. Validate server cash under the shift lock. Save the operation and its audit row in one transaction. Reuse a request UUID for retries from the same form and reject conflicting reuse. Keep the existing offline queue and legacy RPC compatibility. Recheck the receipt at confirmation and require explicit card and SBP acknowledgement on every payment path.
