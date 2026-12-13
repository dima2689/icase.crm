## Context
Use the existing service editor, repair_history, authenticated RPCs, workspaces and realtime channel.

## Decisions
Resolve @names to staff IDs in the editor, validate eligibility on the server and insert history and linked inbox rows in a locked transaction. Keep private text on its separate path. Load only personal mentions, refresh on repair events, focus and periodic reconciliation. Keep the inbox out of the offline POS cache. Revalidate the order and recipient before opening. Use the existing repair form.

## Risks / Trade-offs
Handle ambiguous names, retries, stale responses, point changes, session switches and narrow screens. Roll out additive SQL before the versioned shell.
