## 1. Durable checkout
- [x] 1.1 Add browser and SQL regression checks for offline checkout, replay and conflicts.
- [x] 1.2 Add an atomic, operator-bound RPC and schema fingerprint.
- [x] 1.3 Integrate local storage, confirmation, copy, stock guards, sync and shift protection.
## 2. Release
- [x] 2.1 Validate browser behavior, SQL, OpenSpec and principal gate.
- [x] 2.2 Deploy after CI and check the served release with isolated sales. Release 68dd93a, migration 0025 and deployment run 48882186721 verified.

## 3. Restart without network
- [x] 3.1 Reproduce a complete browser restart with the network disconnected.
- [x] 3.2 Persist only the active register's catalog, warehouse stock, serials and shift data.
- [x] 3.3 Restore the register and reservations with a visible snapshot date and access boundary.
- [x] 3.4 Reconcile queued receipts, validate server access and refresh the snapshot on reconnect.
- [x] 3.5 Verify restart, access isolation, shift closure, reconnection, interrupted receipt cleanup and cold start in the browser suite used by CI.

## 4. Offline PIN
- [x] 4.1 Reproduce refusal after session expiry with persistent Chromium profiles.
- [x] 4.2 Enroll and rate-limit a local six-digit verifier under an online operator.
- [x] 4.3 Restrict offline access by shift, time and account. Reauthorize before replay.
- [x] 4.4 Verify expiry, retry lockout, payment, reconnect, current session and login regressions.

## 5. Offline boot resilience
- [x] 5.1 Trace the pre-boot timeout and measure prepared register restarts on mobile and desktop.
- [x] 5.2 Reproduce unresponsive and failed shell requests in a browser test before the fix.
- [x] 5.3 Make the saved shell available without waiting for a failed connection. Preserve online updates and server authorization.
- [x] 5.4 Verify restarts, payment readiness, credentials, queue replay, cache upgrade, repository gates and release build.
