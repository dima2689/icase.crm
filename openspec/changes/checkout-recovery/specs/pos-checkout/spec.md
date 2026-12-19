## ADDED Requirements
### Requirement: Preserve checkout boundaries
The register SHALL recover an unsubmitted draft on same-tab reload only within its original cashier, point, role, warehouse and shift.
#### Scenario: Reload with unpaid items
- **WHEN** a cashier refreshes before submission
- **THEN** the draft is restored without confirming payment
#### Scenario: Uncertain result
- **WHEN** a payment or refund response lacks a valid reference
- **THEN** retain the operation for verification without reporting success
