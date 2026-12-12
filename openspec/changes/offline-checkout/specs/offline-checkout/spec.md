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

### Requirement: Resume an existing register offline
A prepared register SHALL reopen on the same device after a browser restart without connectivity. It SHALL show when the inventory was last synchronized and reflect local reservations exactly once. A new shift and access to other CRM screens SHALL require online authorization.

#### Scenario: Resume and continue a sale
- **WHEN** a cashier reopens the prepared register offline with unsent receipts
- **THEN** the point, warehouse, shift, product search, prices and available units reflect the last good catalog minus locally reserved stock
- **AND** new eligible receipts join the existing queue

#### Scenario: Recover the connection
- **WHEN** connectivity returns
- **THEN** the register verifies the operator, reconciles receipts with original identifiers and refreshes catalog and inventory even if the queue is empty
- **AND** a closed shift or access denial cannot revive an earlier active snapshot

### Requirement: Offline PIN for an expired session
A cashier SHALL be able to set a six-digit PIN online on the prepared register. Offline PIN access SHALL be limited to that employee and the saved shift for 12 hours from verified online access.

#### Scenario: Session expires offline
- **WHEN** the session expires and the same employee provides the correct device PIN within 12 hours
- **THEN** only the saved register resumes and ordinary sales can be queued
- **AND** synchronization requires a valid server session for that operator

#### Scenario: Refuse access
- **WHEN** five wrong attempts are recorded, another operator is identified, the time window ends, the user signs out or the shift closes
- **THEN** PIN access is unavailable and queued sales remain on the device

### Requirement: Bounded register boot
A device with a successfully installed application shell SHALL be able to load it offline and through a stalled connection.
#### Scenario: Reopen saved register
- **WHEN** a phone or desktop reopens a prepared register and HTML or configuration cannot be fetched or stops mid-response
- **THEN** startup uses the complete installed shell within a bounded wait
- **AND** the original session, PIN, shift and replay checks still apply
#### Scenario: Healthy connection
- **WHEN** the network answers successfully on time
- **THEN** the current page and configuration are used and API responses are never taken from the application shell cache

#### Scenario: Wi-Fi without a server response
- **WHEN** the initial server context lookup stalls on a device with a saved shift for the current operator
- **THEN** the restricted register can resume without waiting for a second network timeout
- **AND** an explicit server access denial never triggers this fallback

#### Scenario: Release transition
- **WHEN** a new HTML page asks for a new configuration URL while the old worker still controls the register
- **THEN** if that request stalls, the worker falls back to its installed configuration within the same deadline
