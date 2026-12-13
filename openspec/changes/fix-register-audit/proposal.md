## Why
The register audit reproduced rounded refunds and history, inconsistent mixed payment counts, fractional return quantities, an unstable CRM preference during offline restart and slow cold CRM payment.

## What Changes
- Keep receipt amounts in kopeks through browser and PostgreSQL returns, including repeat partial refunds and discounts.
- Count distinct receipts and render accurate totals. Preserve CRM preference during restricted startup.
- Prioritize #pos checkout ahead of unrelated CRM scripts and history.

## Capabilities
### New Capabilities
- `register-integrity` covers monetary and startup regressions from the register audit.

## Impact
Browser bundles, offline shell, create_return RPC implementation and schema fingerprints. No history rewrite or change of RPC signature.

## POS workspace follow-up
Protect cash operations and online sales against stale dialogs and retries. Verify the dedicated POS workspace with mobile and desktop layouts, including offline checkout.
