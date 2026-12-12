## Context

The PWA caches code. Only a successful server sale writes stock, units and the cash journal. A pending receipt is distinct from a parked cart.

## Goals / Non-Goals

Allow sales during an outage in a loaded shift. Preserve the queue across restart. No storage of session tokens, customer contacts or a full offline CRM. A fresh login and opening a new shift require connectivity. A valid existing cashier session can resume the saved open shift offline.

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

## Restart

Use the existing IndexedDB and PWA support. Store one complete, versioned point snapshot on the device. Select fields explicitly, excluding credentials, clients, purchase prices and sales. Save raw server quantities, reapply the receipt queue at startup and retain reservations until stock refresh is committed. Record acknowledged request IDs in the snapshot before removing their reservations so that a crash between writes cannot apply the same deduction twice. Restore only for the same operator with an unexpired session. Recheck access and refresh inventory even without receipts on reconnection. Keep service worker fallback local to the shell. Verify browser restarts with a persistent profile, service worker, changing mock inventory and actual network isolation.
