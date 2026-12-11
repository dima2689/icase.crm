## Context

The existing POS route calls the transactional `create_pos_sale` RPC. The backend determines warranty for catalogs and accepts a custom warranty for manual lines.

## Goals / Non-Goals

- Restore search, receipt and payment in the existing cash register, on desktop and mobile.
- Keep the existing sale contract and warehouse and shift validation. Payment methods record confirmed tender, including SBP accepted outside the CRM.

## Decisions

Start historical data separately from transaction data. Guard history-dependent views and cash operations until the balances and histories they use are complete. Calculate payment allocation and change using integer kopecks, converting back to rubles for the sale RPC. Use one validation result for the payment interface and confirmation. Show catalog warranty without editing, and keep manual warranty editable.

## Risks / Trade-offs

A failed history read must surface a retry and keep history-dependent controls unavailable. Browser tests replace the sale request with a controlled response.
