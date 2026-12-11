## Context

The PWA caches code. Only a successful server sale writes stock, units and the cash journal. A pending receipt is distinct from a parked cart.

## Goals / Non-Goals

Allow sales during an outage in a loaded shift. Preserve the queue across restart. No storage of session tokens, customer contacts or a full offline CRM. A fresh login and loading a shift require connectivity.

## Decisions

Use native IndexedDB transactions to record the sale before dispatch, including normal checkout in the supported path. A transaction failure retains the cart. Cash, confirmed terminal and confirmed SBP payments are supported. Do not issue credit, spend points, create customers or take trade-ins offline. Keep the existing online path for advanced operations. The server checks the authenticated operator, point, original shift and payload, serializes retries and wraps the existing atomic sale RPC. Pending quantities and units reduce local availability. Automatic retries use the same request, never repeat a payment. Show the receipt, change and copy while offline. Block local shift close until reconciled.

## Risks / Trade-offs

Other devices can sell the same stock or close the shift. Server conflicts stay visible for review. Clearing browser data can destroy unsent sales. A provisional copy is not a fiscal receipt.

## Migration Plan

Apply an additive migration before the versioned shell. Existing clients still call create_pos_sale. Retain the ledger if the frontend rolls back.

## Review

- Network indicators can be stale. Confirm external payments before sending the normal eligible request as well. Reset the confirmation when allocation changes.
- Acknowledge only the original cashier and shift. Retain local stock reservations until the register refreshes stock and units. Serialize shift closure before computing expected cash.
- Server rejections during replay stay visible with their reason. Resolve inventory discrepancies with the manager and retry. Never move a receipt to a new shift automatically.
