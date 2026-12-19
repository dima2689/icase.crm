## Context
The application shares global views and RPCs. Some views apply whole-ruble tolerances to two-decimal amounts. Saving an edited purchase currently deletes lines across independent requests.

## Goals / Non-Goals
Exercise every non-register screen. Verify representative transactions with disposable fixtures. Avoid real external payments, customer messages, account changes and historical recalculation.

## Decisions
Run the shell with the existing Playwright fixture and an isolated PostgreSQL schema. Use integer kopeks for calculations and compare NUMERIC amounts exactly on the server. Preserve the existing roles. Replace separate purchase order writes with an atomic operation that retains row permissions.

## Risks / Trade-offs
Stale clients may submit rounded amounts. Deploy server and versioned assets together. Gate rollout on local checks and CI. Restore the previous web release in case of regression and preserve transaction records.

Use a UUID per new document in the interactive form. Preserve the receiving UUID with the local draft. Reject an already committed ID without updating lines. Preserve explicit XML quantities until review and reject fractional units and invalid payments before writing data.

## Repair workflow checks
Use service workspace URLs and the existing Chromium suite with synthetic customers, intercepted writes and print previews. Verify persisted transitions in a disposable database with rollback. Preserve entered data during background refreshes, recalculate derived amounts in kopeks and keep order selections consistent when inputs change. Exercise owner, master and seller paths. Do not contact customers or modify real records.

Attach one request ID to each intake or advance form. Use the existing repair ID constraint for intake and an RLS-protected acknowledgement for advances. Lock the repair before recording an advance and lock the active shift before posting cash. Save model, inspection and selected services with the intake. Check the displayed price and linked part against the current catalogue before committing a model-priced work item. Upload photos separately with an explicit failure notice.

## v213
Track the last complete phone within the form. Reset linked identity on replacement. Keep pending order input in the draft through redraws and require explicit addition or clearing.
Invalidate previews synchronously and check file revision before rendering asynchronous results.

## v214
Use a server deletion guard for all foreign keys, including cascading links. Preserve existing price and cost when input is incomplete. Check free stock at posting and keep drafts editable.

## v215
Group returns by sale ID. Subtract refunded amounts and restore returned line costs in kopeks. Keep date-scoped reports independent.
