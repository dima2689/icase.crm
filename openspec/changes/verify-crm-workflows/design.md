## Context
The application shares global views and RPCs. Some views apply whole-ruble tolerances to two-decimal amounts. Saving an edited purchase currently deletes lines across independent requests.

## Goals / Non-Goals
Exercise every non-register screen. Verify representative transactions with disposable fixtures. Avoid real external payments, customer messages, account changes and historical recalculation.

## Decisions
Run the shell with the existing Playwright fixture and an isolated PostgreSQL schema. Use integer kopeks for calculations and compare NUMERIC amounts exactly on the server. Preserve the existing roles. Replace separate purchase order writes with an atomic operation that retains row permissions.

## Risks / Trade-offs
Stale clients may submit rounded amounts. Deploy server and versioned assets together. Gate rollout on local checks and CI. Restore the previous web release in case of regression and preserve transaction records.

Use a UUID per new document in the interactive form. Preserve the receiving UUID with the local draft. Reject an already committed ID without updating lines. Preserve explicit XML quantities until review and reject fractional units and invalid payments before writing data.
