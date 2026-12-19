Retry opening IndexedDB once only if starting the transaction failed before reserving any goods. Never switch queues after dispatch. Only an explicit shift rejection allows closing the old payment dialog and refreshing shifts. Require a sale ID before clearing the cart. Keep the existing request ID for reconciliation after ambiguous responses.

## Verification
Run tests/ui/pos_workflows.py with Playwright for a closed database, stale shift, empty or malformed acknowledgement and successful reconciliation on narrow and desktop screens. Both RPCs return a UUID. The original request must remain recoverable for any other response. Use tests/pilot/check.sh with PILOT_PYTHON for the SQL receipt and lost response checks. Do not submit a production transaction.

## Production evidence and revised scope
The screenshot identified SQLSTATE 42703. Replaying block 4 of 0043 from 23e124f^ on an isolated database reproduced the same error in pos_warehouse.sql. Editing an applied migration did not replace installed routines. Migration 0066 replaces only the incompatible create_sale signature/body with the clean 0027 + 0055 definition in one transaction. Argument names changed, so PostgreSQL requires dropping that signature without CASCADE. Restore the normal grants. No ledger rewrite.
