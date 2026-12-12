## Why

A cashier with a loaded register and an open shift needs to finish serving shoppers through connection loss, including when the response to a sale is lost.

## What Changes

- Reopen a prepared register in the same valid session after a complete restart. Keep its catalog and stock current on reconnect, including when there are no pending sales.
- Persist confirmed sales on the device and show a printable provisional copy until the server acknowledges them.
- Replay with a stable identifier and the original operator, warehouse and shift. Surface conflicts for manual review.

## Capabilities

### New Capabilities
- `offline-checkout` covers interrupted connectivity in the active register.

## Impact

POS, startup, local browser storage, PWA, PostgreSQL migration, checkout regression tests. No offline authentication or payment processing.

Extend the existing offline register with a six-digit device PIN for the original operator when the server session expires. The PIN only unlocks the saved shift for up to 12 hours from online authorization. It cannot authenticate to the server.
