## ADDED Requirements

### Requirement: Interruption during an open shift
The register SHALL durably save a pending receipt before clearing the cart and show its status and printable copy. It SHALL require actual confirmation for card and SBP, reject unsupported offline tenders and protect pending quantities.

#### Scenario: Customer leaves during outage
- **WHEN** an authenticated cashier confirms cash, terminal or SBP in a loaded open shift without connectivity
- **THEN** the cashier sees the local receipt and can start another sale without losing that receipt

### Requirement: Reconciliation
The register SHALL retry pending receipts for the same operator on reconnection or restart. Server retries SHALL produce at most one sale for the original content and shift. Unresolved receipts SHALL remain available and prevent closing that shift on this device.

#### Scenario: Lost response
- **WHEN** the same sale is retried after a committed transaction
- **THEN** the server returns the original sale without another stock or money movement

#### Scenario: Conflict
- **WHEN** the shift or stock is no longer valid
- **THEN** the receipt remains visible with its error and the system does not move it to another shift
