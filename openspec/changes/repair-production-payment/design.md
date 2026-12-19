Retry opening IndexedDB once only if starting the transaction failed before reserving any goods. Never switch queues after dispatch. Only an explicit shift rejection allows closing the old payment dialog and refreshing shifts. Require a sale ID before clearing the cart. Keep the existing request ID for reconciliation after ambiguous responses.

## Verification
Run tests/ui/pos_workflows.py with Playwright for a closed database, stale shift, empty or malformed acknowledgement and successful reconciliation on narrow and desktop screens. Both RPCs return a UUID. The original request must remain recoverable for any other response. Use tests/pilot/check.sh with PILOT_PYTHON for the SQL receipt and lost response checks. Do not submit a production transaction.
