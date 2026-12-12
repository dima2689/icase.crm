## Context

The PWA caches code. Only a successful server sale writes stock, units and the cash journal. A pending receipt is distinct from a parked cart.

## Goals / Non-Goals

Allow sales during an outage in a loaded shift. Preserve the queue across restart. No storage of session tokens, customer contacts or a full offline CRM. A fresh login and opening a new shift require connectivity. The saved open shift can resume offline with a valid cashier session or a time-limited local PIN.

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

## PIN after session expiry

Keep the existing online login and the valid-session restart path. Set or replace a six-digit PIN after online operator and shift verification in the POS. Store an operator-specific salted Web Crypto verifier and persistent failure count in the register database. Limit entry to five consecutive mistakes before online authentication. Only the current snapshot can unlock. Bind its authorization to the operator, point, warehouse and shift. Expire after 12 hours from the online check, never from catalog writes or PIN use. Reject backwards clock changes before authorization. Check expiry at unlock, on foreground and at payment. Recheck access when online. Retain receipts if reauthentication is needed.

This is a local screen lock for a trusted device. It cannot protect against a person with control of browser storage, code or the device clock. A server-side revocation during an outage is discoverable only on reconnection.

## Startup resilience

The HTML parser loads configuration before the boot bundle. Measure both stages independently. Use the installed application's own cache for offline navigation and configuration and limit the network wait, including response body delivery. Keep a complete fallback independent of runtime navigation writes. Do not cache API data or change authentication, PIN, inventory or queue ownership.

Allow up to 1.5 seconds per network-first shell response when a local copy exists. If the service worker reports no network, return the installed copy immediately. During the initial register context request on a controlled page, wait up to 2.4 seconds and check for a usable shift for this operator before skipping the standard retry. On reconnect, revalidate access as usual. Requests for other screens, the first visit and normal reconciliation keep the regular retry policy.
