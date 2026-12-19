## ADDED Requirements
### Requirement: Preserve checkout across interruptions
The POS SHALL recover a closed receipt store before dispatch and preserve an unresolved sale until confirmation.
#### Scenario: Closed database
- **WHEN** transaction creation fails because the connection closed
- **THEN** reopen once and submit at most once
#### Scenario: Shift rejected
- **WHEN** the server explicitly rejects a stale shift
- **THEN** refresh shift data and retain the cart without automatic resale
#### Scenario: No sale ID
- **WHEN** an online sale returns no identifier
- **THEN** preserve the request and verify its status before retry
#### Scenario: Previously installed incompatible checkout routine
- **WHEN** a tracked installation still has the old create_sale writing repair_charge
- **THEN** restore the supported sale routine and permissions without rewriting sales or duplicating stock or cash entries
