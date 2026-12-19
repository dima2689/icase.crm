## ADDED Requirements
### Requirement: Sale and checkout
The POS SHALL use the supplied phone and desktop layouts with one shared receipt.
#### Scenario: Phone
- **WHEN** a cashier adds a product and opens the basket
- **THEN** the total and quantity match the receipt and changes reach payment
#### Scenario: Desktop
- **WHEN** a cashier switches catalog modes
- **THEN** the receipt stays visible on wide screens

### Requirement: Register scope
The register SHALL omit repair shortcuts and repair prompts without changing financial totals or global CRM permissions.
#### Scenario: Operations
- **WHEN** an owner opens register operations
- **THEN** the drawer shows sales and shift controls without repair links, and global navigation remains accessible
#### Scenario: Receipt tools
- **WHEN** the cashier opens a phone receipt
- **THEN** the total is prominent and the receipt title opens secondary actions

### Requirement: Interrupted startup
The register SHALL preserve an unsubmitted draft through repeated reloads while the shift is loading and consume it only once after validating its scope.
#### Scenario: Another reload before shift readiness
- **WHEN** a cashier reloads again before the open shift arrives
- **THEN** the same authorized shift restores one draft and requires fresh payment confirmation

### Requirement: Reachable payment
The register SHALL keep the final sale action accessible on small screens.
#### Scenario: A narrow phone
- **WHEN** a cashier selects a card payment
- **THEN** the confirmation control and sale action are visible and confirmation remains mandatory

### Requirement: Quick register controls
The register SHALL preserve receipt contents when changing catalog presentation and distinguish exact cash from a custom tender.
#### Scenario: Catalog
- **WHEN** the active catalog tab is pressed again
- **THEN** the phone switches grouped list and tile view without clearing the receipt
#### Scenario: Cash
- **WHEN** exact cash is selected
- **THEN** only that choice is selected, the confirmation remains explicit and no change entry is required
#### Scenario: Recovery
- **WHEN** the idle receipt store closed before sending a sale
- **THEN** reopen once before dispatch and preserve the draft on rejection
#### Scenario: Mixed payment
- **WHEN** a cashier assigns the unpaid remainder to another tender
- **THEN** retain all previous amounts and require confirmation for the electronic amount
#### Scenario: Fully offset receipt
- **WHEN** trade-in and discount cover the receipt
- **THEN** the final action remains visible with no positive tender
#### Scenario: Changing the cash share
- **WHEN** a cashier changes a cash share previously filled by exact payment
- **THEN** the calculated tender is cleared and the cashier must specify actual cash received before submitting
#### Scenario: Online retry without connectivity
- **WHEN** an online operation needs reconciliation and connectivity is lost
- **THEN** the register keeps its request identifier and requires connection without suggesting a second offline receipt
#### Scenario: Offline reload with interrupted page teardown
- **WHEN** the current tab reloads without a final pagehide callback
- **THEN** a valid unsent draft restores for the same cashier and shift without carrying a bank confirmation

#### Scenario: Anonymous offline checkout loses session storage
- **WHEN** an anonymous offline catalog checkout reloads without its session storage entry
- **THEN** the same tab can restore ordinary non-serialized lines from its tab-specific copy with the same scope checks
- **AND** opening a new tab or submitting the receipt must not restore a new sale from that entry
