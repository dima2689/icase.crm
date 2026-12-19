## ADDED Requirements
### Requirement: Warehouse search and receiving
Warehouse search SHALL reflect visible product rows and the primary receipt action SHALL preserve the destination.
#### Scenario: Secondary code
- **WHEN** a user searches for the second IMEI or serial number
- **THEN** the matching item and its stock totals appear
#### Scenario: Receipt
- **WHEN** a user opens receiving from an available warehouse
- **THEN** receiving uses that warehouse without replacing another unfinished receipt
#### Scenario: Draft-only receipt
- **WHEN** an employee can receive but has an explicit posting restriction
- **THEN** the full form allows a draft and neither quick nor full receipt offers posting
