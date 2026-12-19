## Why
The live cashier reports failure after confirming a sale. A stale shift, a closed receipt database and an unconfirmed response require different recovery paths.
## What Changes
Recover an interrupted connection to the local queue before submission. Refresh stale shifts after rejection. Keep ambiguous receipts recoverable.
## Capabilities
### New Capabilities
- pos-payment: payment failure recovery
## Impact
Production POS client and isolated browser tests only.
