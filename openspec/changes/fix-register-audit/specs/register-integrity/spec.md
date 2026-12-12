## ADDED Requirements

### Requirement: Accurate returns
The register SHALL use whole quantities and exact kopeks across display, reporting and settlement.
#### Scenario: Full and partial returns
- **WHEN** two units costing 100.25 each are returned
- **THEN** the refund is 200.50 in full or 100.25 for each separate return
- **AND** fractional units, duplicate items and amounts above the remaining entitlement are rejected
#### Scenario: Indivisible discounts
- **WHEN** discounted items are returned separately
- **THEN** cumulative allocations equal the discounted value and cannot exceed the remaining receipt balance
#### Scenario: Authorized cash returns
- **WHEN** the seller has no assigned point
- **THEN** deny the return
- **WHEN** two returns draw against the same shift concurrently
- **THEN** the second checks the balance after the first commits

#### Scenario: Counted cash
- **WHEN** the amount counted differs by one kopek
- **THEN** show the actual shortage or surplus and require an explanation from one ruble

#### Scenario: Split tender
- **WHEN** a receipt has cash and card payments
- **THEN** both payments contribute to revenue and the receipt counts once

### Requirement: CRM register startup
The CRM register SHALL remain available during deferred loading and restricted offline restart.
#### Scenario: Cold CRM link
- **WHEN** scripts for unrelated CRM screens are delayed
- **THEN** an authorized cashier can add a product and reach payment
#### Scenario: Reopening CRM offline
- **WHEN** a saved shift reopens using the explicit CRM register link
- **THEN** only the register is available offline and the verified workspace returns on authorized reconnect
