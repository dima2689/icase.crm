## Context
Use existing repair records, point scope, history, price calculation and actions. The service workspace starts on the overview. Other workspaces retain their normal view.

## Goals / Non-Goals
Keep keyboard and touch paths efficient. Preserve the existing board, intake, parts, warranty, payment, printing and issue workflows. Do not fabricate figures or add unsupported external services.

## Decisions
Use a regular modal for a filtered list and a native dialog for the focused preview above it. Keep search history in memory per staff and point. Compute financial indicators in kopeks from repair cash movements. Use existing payroll rules only for authorized staff. Store private comments separately from shared history with no direct client grants. Load them on demand using role-checked RPCs.

## Risks / Trade-offs
The reference shows a desktop, so narrow screens stack panels and use order rows. Check on 320 to 1440 px. Deploy additive SQL before assets. Previous clients can continue using public notes.
